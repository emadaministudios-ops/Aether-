import os
import logging
import asyncio
import re
import socket
import time
from datetime import datetime, timezone
from typing import List, Dict, Any, Optional, Callable, Tuple

import requests


class AetherBrain:
    """The central reasoning engine of Aether with model failover."""

    def __init__(self, api_key: Optional[str] = None):
        self.bytez_api_key = (api_key or os.getenv("BYTEZ_API_KEY", "")).strip()
        self.anthropic_api_key = os.getenv("ANTHROPIC_API_KEY", "").strip()

        self.bytez_models = self._load_csv_env(
            "AETHER_BYTEZ_MODELS",
            [
                "mistralai/Mistral-7B-Instruct-v0.2",
                "Qwen/Qwen3-4B",
            ],
        )
        self.anthropic_models = self._load_csv_env("AETHER_ANTHROPIC_MODELS", [])
        self.provider_order = self._load_csv_env("AETHER_PROVIDER_ORDER", ["bytez", "anthropic"])

        self.model_id = self.bytez_models[0] if self.bytez_models else "unconfigured"
        self.active_provider = "bytez"
        self.active_model_id = self.model_id
        self.api_url = "https://api.bytez.com/models/v2"

        self.history: List[Dict[str, str]] = []
        self.max_history_messages = 16
        self.max_message_chars = 3000
        self.connect_timeout_seconds = 3
        self.read_timeout_seconds = 10
        self.live_data_timeout_seconds = 4
        self.host_probe_timeout_seconds = 1.25
        self.host_probe_ttl_seconds = 45
        self.system_prompt = (
            "You are Aether, an executive reasoning system with strong prediction capability. "
            "Always provide probabilistic forecasts when prediction is requested. "
            "Never use placeholders (for example: [insert current Bitcoin price here]). "
            "When live context is provided, ground analysis in those concrete facts and include the timestamp."
        )
        self.tools = {}
        self.logger = logging.getLogger("AetherBrain")
        self.http = requests.Session()
        self.last_packet: Dict[str, Any] = self._blank_packet()
        self.response_cache: Dict[str, Dict[str, Any]] = {}
        self.max_cache_size = 32
        self.last_model_error = ""
        self.model_states: Dict[str, Dict[str, Any]] = {}
        self.provider_states: Dict[str, Dict[str, Any]] = {}
        self.host_probe_cache: Dict[str, Dict[str, float]] = {}

    def register_tool(self, name: str, func: Callable, schema: Dict[str, Any]):
        """Registers a tool that Aether can use."""
        self.tools[name] = {"func": func, "schema": schema}
        self.logger.info(f"Tool '{name}' registered.")

    async def think(self, user_input: str) -> str:
        """Processes user input with provider/model fallback."""
        user_input = user_input.strip()
        if not user_input:
            return "Please provide a valid request."

        start_time = time.perf_counter()
        live_context = await asyncio.to_thread(self._fetch_live_context, user_input)
        cache_key = self._cache_key(user_input, live_context)
        if cache_key in self.response_cache:
            cached = self.response_cache[cache_key]
            self.last_packet = cached["packet"]
            return cached["response"]

        model_response, model_meta, model_error = await self._request_best_model(user_input, live_context)
        if not model_response:
            model_response = self._fallback_response(user_input, live_context, model_error)

        clean_response = self._sanitize_response(model_response, live_context)
        latency_ms = int((time.perf_counter() - start_time) * 1000)
        packet = self._build_packet(user_input, clean_response, live_context, latency_ms, model_error, model_meta)
        final_response = self._format_response(packet)

        self._append_history("user", user_input)
        self._append_history("assistant", final_response)
        self.last_packet = packet
        self._cache_response(cache_key, packet, final_response)
        return final_response

    async def execute_complex_task(self, task: str) -> str:
        """Handles multi-step reasoning and tool execution."""
        return await self.think(f"Execute this task: {task}")

    def get_last_packet(self) -> Dict[str, Any]:
        """Returns the latest structured response payload for the UI."""
        return dict(self.last_packet)

    def _load_csv_env(self, env_name: str, default: List[str]) -> List[str]:
        raw = os.getenv(env_name, "")
        if not raw.strip():
            return list(default)
        return [item.strip() for item in raw.split(",") if item.strip()]

    def _append_history(self, role: str, content: str):
        self.history.append({"role": role, "content": content})
        if len(self.history) > 120:
            self.history = self.history[-120:]

    def _trimmed_history(self) -> List[Dict[str, str]]:
        trimmed: List[Dict[str, str]] = []
        for item in self.history[-self.max_history_messages:]:
            trimmed.append(
                {
                    "role": item.get("role", "user"),
                    "content": item.get("content", "")[: self.max_message_chars],
                }
            )
        return trimmed

    async def _request_best_model(
        self, user_input: str, live_context: Dict[str, Any]
    ) -> Tuple[str, Dict[str, Any], Optional[str]]:
        messages = self._build_messages(user_input, live_context)
        candidates = self._candidate_order_for_prompt(user_input)
        if not candidates:
            return "", {}, "No remote providers are configured. Add BYTEZ_API_KEY or ANTHROPIC_API_KEY to enable model-backed responses."
        errors: List[str] = []
        blocked_providers = set()

        for candidate in candidates:
            candidate_key = f"{candidate['provider']}::{candidate['model_id']}"
            provider_state = self._provider_state(candidate["provider"])
            now = time.time()
            if candidate["provider"] in blocked_providers:
                continue
            if now < provider_state["backoff_until"]:
                remaining = int(provider_state["backoff_until"] - now)
                errors.append(f"{candidate['provider']} provider in backoff for {remaining}s")
                blocked_providers.add(candidate["provider"])
                continue

            state = self._model_state(candidate_key)
            if now < state["backoff_until"]:
                remaining = int(state["backoff_until"] - now)
                errors.append(f"{candidate_key} in backoff for {remaining}s")
                continue
            if not self._provider_reachable(candidate["provider"]):
                provider_state["backoff_until"] = now + 30
                errors.append(f"{candidate['provider']} provider unreachable from this device")
                blocked_providers.add(candidate["provider"])
                continue

            try:
                t0 = time.perf_counter()
                if candidate["provider"] == "bytez":
                    text = await self._request_bytez(candidate["model_id"], messages)
                elif candidate["provider"] == "anthropic":
                    text = await self._request_anthropic(candidate["model_id"], messages)
                else:
                    raise RuntimeError(f"Unsupported provider: {candidate['provider']}")

                latency_ms = int((time.perf_counter() - t0) * 1000)
                clean_text = self._normalize_model_output(text)
                self._record_model_success(candidate_key, latency_ms)
                self.active_provider = candidate["provider"]
                self.active_model_id = candidate["model_id"]
                self.model_id = candidate["model_id"]
                return (
                    clean_text,
                    {
                        "provider": candidate["provider"],
                        "model_id": candidate["model_id"],
                        "raw_model_output_latency_ms": latency_ms,
                    },
                    None,
                )
            except Exception as exc:
                error_text = str(exc)
                self.last_model_error = error_text
                self._apply_backoff(candidate_key, error_text)
                if self._is_provider_wide_error(error_text):
                    blocked_providers.add(candidate["provider"])
                self.logger.error(f"Brain connection failed for {candidate_key}: {exc}")
                errors.append(f"{candidate_key}: {error_text}")

        return "", {}, " | ".join(errors) if errors else "No configured models were available."

    def _build_messages(self, user_input: str, live_context: Dict[str, Any]) -> List[Dict[str, str]]:
        live_facts = live_context.get("facts", [])
        live_context_block = ""
        if live_facts:
            fact_lines = "\n".join(f"- {fact}" for fact in live_facts)
            live_context_block = (
                "\nUse these verified live facts in your answer:\n"
                f"{fact_lines}\n"
                "Do not invent additional live numbers."
            )

        return [
            {"role": "system", "content": self.system_prompt + live_context_block},
            *self._trimmed_history(),
            {"role": "user", "content": user_input},
        ]

    def _candidate_order_for_prompt(self, user_input: str) -> List[Dict[str, str]]:
        lower = user_input.lower()
        prefers_qwen = any(
            token in lower
            for token in ("code", "debug", "technical", "deep", "architecture", "refactor", "reason")
        )

        ordered_bytez = list(self.bytez_models)
        if prefers_qwen:
            ordered_bytez.sort(key=lambda model: 0 if "qwen" in model.lower() else 1)
        else:
            ordered_bytez.sort(key=lambda model: 0 if "mistral" in model.lower() else 1)

        candidates: List[Dict[str, str]] = []
        for provider in self.provider_order:
            if provider == "bytez" and self.bytez_api_key:
                for model_id in ordered_bytez:
                    candidates.append({"provider": "bytez", "model_id": model_id})
            if provider == "anthropic" and self.anthropic_api_key:
                for model_id in self.anthropic_models:
                    candidates.append({"provider": "anthropic", "model_id": model_id})
        return candidates

    async def _request_bytez(self, model_id: str, messages: List[Dict[str, str]]) -> str:
        payload = {
            "messages": messages,
            "params": {
                "temperature": 0.25,
                "max_new_tokens": 500,
            },
        }
        headers = {
            "Authorization": f"Bearer {self.bytez_api_key}",
            "Content-Type": "application/json",
        }
        response = await asyncio.to_thread(
            self.http.post,
            f"{self.api_url}/{model_id}",
            json=payload,
            headers=headers,
            timeout=(self.connect_timeout_seconds, self.read_timeout_seconds),
        )
        response.raise_for_status()
        data = response.json()

        if "error" in data and data["error"]:
            raise RuntimeError(str(data["error"]))

        output = data.get("output", {})
        if isinstance(output, dict):
            message = output.get("content", "")
        else:
            message = str(output)
        return message.strip()

    async def _request_anthropic(self, model_id: str, messages: List[Dict[str, str]]) -> str:
        system_blocks = [item["content"] for item in messages if item.get("role") == "system"]
        chat_messages = [
            {"role": item["role"], "content": item["content"]}
            for item in messages
            if item.get("role") in {"user", "assistant"}
        ]
        payload: Dict[str, Any] = {
            "model": model_id,
            "max_tokens": 900,
            "messages": chat_messages,
        }
        if system_blocks:
            payload["system"] = "\n".join(system_blocks)

        headers = {
            "Content-Type": "application/json",
            "anthropic-version": "2023-06-01",
            "X-Api-Key": self.anthropic_api_key,
        }
        response = await asyncio.to_thread(
            self.http.post,
            "https://api.anthropic.com/v1/messages",
            json=payload,
            headers=headers,
            timeout=(self.connect_timeout_seconds, self.read_timeout_seconds),
        )
        response.raise_for_status()
        data = response.json()
        blocks = data.get("content", [])
        text = "".join(block.get("text", "") for block in blocks if block.get("type") == "text")
        return text.strip()

    def _normalize_model_output(self, text: str) -> str:
        clean = text.strip()
        clean = re.sub(r"<think>.*?</think>", "", clean, flags=re.IGNORECASE | re.DOTALL).strip()
        clean = re.sub(r"\n{3,}", "\n\n", clean)
        return clean

    def _model_state(self, candidate_key: str) -> Dict[str, Any]:
        if candidate_key not in self.model_states:
            self.model_states[candidate_key] = {
                "backoff_until": 0.0,
                "failures": 0,
                "successes": 0,
                "last_latency_ms": 0,
            }
        return self.model_states[candidate_key]

    def _provider_state(self, provider: str) -> Dict[str, Any]:
        if provider not in self.provider_states:
            self.provider_states[provider] = {"backoff_until": 0.0}
        return self.provider_states[provider]

    def _record_model_success(self, candidate_key: str, latency_ms: int):
        state = self._model_state(candidate_key)
        state["backoff_until"] = 0.0
        state["failures"] = 0
        state["successes"] += 1
        state["last_latency_ms"] = latency_ms

    def _provider_reachable(self, provider: str) -> bool:
        hosts = {
            "bytez": "api.bytez.com",
            "anthropic": "api.anthropic.com",
        }
        host = hosts.get(provider)
        if not host:
            return True
        return self._host_is_reachable(host)

    def _host_is_reachable(self, host: str, port: int = 443) -> bool:
        cache_key = f"{host}:{port}"
        cached = self.host_probe_cache.get(cache_key)
        now = time.time()
        if cached and now < cached["expires_at"]:
            return bool(cached["reachable"])

        reachable = False
        try:
            with socket.create_connection((host, port), timeout=self.host_probe_timeout_seconds):
                reachable = True
        except OSError:
            reachable = False

        ttl = self.host_probe_ttl_seconds if reachable else 15
        self.host_probe_cache[cache_key] = {
            "reachable": 1.0 if reachable else 0.0,
            "expires_at": now + ttl,
        }
        return reachable

    def _fetch_live_context(self, user_input: str) -> Dict[str, Any]:
        lower = user_input.lower()
        context: Dict[str, Any] = {
            "needs_live": self._needs_live_data(lower),
            "facts": [],
            "errors": [],
            "symbols": [],
            "timestamp_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "btc_price_usd": None,
        }

        if any(token in lower for token in ("bitcoin", "btc")):
            context["symbols"].append("BTC")
            try:
                if not self._host_is_reachable("api.coingecko.com"):
                    raise RuntimeError("CoinGecko is unreachable from this device.")
                response = self.http.get(
                    "https://api.coingecko.com/api/v3/simple/price",
                    params={
                        "ids": "bitcoin",
                        "vs_currencies": "usd",
                        "include_last_updated_at": "true",
                    },
                    timeout=(self.connect_timeout_seconds, self.live_data_timeout_seconds),
                )
                response.raise_for_status()
                payload = response.json()
                btc = payload.get("bitcoin", {})
                price = btc.get("usd")
                updated_at = btc.get("last_updated_at")
                if isinstance(price, (int, float)):
                    context["btc_price_usd"] = float(price)
                    if isinstance(updated_at, int):
                        dt = datetime.fromtimestamp(updated_at, tz=timezone.utc)
                        stamp = dt.isoformat(timespec="seconds")
                    else:
                        stamp = context["timestamp_utc"]
                    context["facts"].append(
                        f"BTC spot price is ${price:,.2f} USD (source: CoinGecko, updated {stamp})."
                    )
            except Exception as exc:
                context["errors"].append(f"BTC feed unavailable: {exc}")

        if context["needs_live"] and not context["facts"]:
            context["facts"].append("Live data request detected, but no external feed returned a verified value.")
        return context

    def _needs_live_data(self, lower_text: str) -> bool:
        live_tokens = (
            "live",
            "current",
            "right now",
            "today",
            "latest",
            "price",
            "market cap",
            "btc",
            "bitcoin",
            "eth",
            "ethereum",
            "stock",
            "quote",
        )
        return any(token in lower_text for token in live_tokens)

    def _needs_prediction(self, lower_text: str) -> bool:
        prediction_tokens = (
            "predict",
            "prediction",
            "forecast",
            "outlook",
            "project",
            "projection",
            "where will",
            "future price",
            "next move",
        )
        return any(token in lower_text for token in prediction_tokens)

    def _sanitize_response(self, text: str, live_context: Dict[str, Any]) -> str:
        clean = text.strip()
        btc_price = live_context.get("btc_price_usd")
        placeholder_pattern = re.compile(r"\[(?:insert|add|provide)[^\]]+\]", re.IGNORECASE)
        if placeholder_pattern.search(clean):
            replacement = "verified value unavailable"
            if isinstance(btc_price, (int, float)):
                replacement = f"${btc_price:,.2f} USD"
            clean = placeholder_pattern.sub(replacement, clean)

        if self._contains_prediction_refusal(clean):
            clean += "\n\nI am providing a probabilistic forecast below based on available context."
        return clean

    def _contains_prediction_refusal(self, text: str) -> bool:
        refusal_phrases = (
            "cannot predict",
            "can't predict",
            "cannot forecast",
            "can't forecast",
            "do not predict",
            "don't predict",
        )
        lower = text.lower()
        return any(phrase in lower for phrase in refusal_phrases)

    def _prediction_from_context(self, user_input: str, live_context: Dict[str, Any], response_text: str) -> str:
        lower = user_input.lower()
        wants_prediction = self._needs_prediction(lower) or "btc" in lower or "bitcoin" in lower
        btc_price = live_context.get("btc_price_usd")
        if not wants_prediction:
            return "Not requested."

        if isinstance(btc_price, (int, float)):
            low = btc_price * 0.97
            mid = btc_price
            high = btc_price * 1.03
            bias = "neutral"
            if any(k in lower for k in ("bull", "up", "buy", "breakout")):
                bias = "mild bullish"
                low, high = btc_price * 0.98, btc_price * 1.05
            if any(k in lower for k in ("bear", "down", "sell", "risk off")):
                bias = "mild bearish"
                low, high = btc_price * 0.95, btc_price * 1.02
            return (
                f"24h probabilistic range for BTC: ${low:,.2f} to ${high:,.2f} "
                f"(center ${mid:,.2f}, bias: {bias}, confidence: 0.58)."
            )

        if self._contains_prediction_refusal(response_text):
            return (
                "Probabilistic baseline: no verified market feed available, "
                "use a low-confidence scenario set (confidence: 0.35)."
            )
        return "Forecast generated from qualitative context with moderate uncertainty (confidence: 0.45)."

    def _extract_reasoning(self, text: str) -> str:
        one_line = " ".join(text.split())
        if len(one_line) > 220:
            return one_line[:217] + "..."
        return one_line or "No reasoning text available."

    def _build_packet(
        self,
        user_input: str,
        response_text: str,
        live_context: Dict[str, Any],
        latency_ms: int,
        model_error: Optional[str],
        model_meta: Dict[str, Any],
    ) -> Dict[str, Any]:
        prediction = self._prediction_from_context(user_input, live_context, response_text)
        market_analysis = "No market-specific analysis requested."
        if live_context.get("btc_price_usd") is not None:
            market_analysis = f"BTC live spot anchored at ${live_context['btc_price_usd']:,.2f}."
        elif live_context.get("needs_live"):
            market_analysis = "Live data requested but no verified market feed responded."

        confidence = 62
        if "confidence: 0.58" in prediction:
            confidence = 58
        elif "confidence: 0.35" in prediction:
            confidence = 35

        provider = model_meta.get("provider", self.active_provider)
        model_id = model_meta.get("model_id", self.active_model_id)
        return {
            "reasoning": self._extract_reasoning(response_text),
            "market_analysis": market_analysis,
            "prediction": prediction,
            "response": response_text,
            "live_data": live_context,
            "latency_ms": latency_ms,
            "model_error": model_error,
            "confidence": confidence,
            "provider": provider,
            "model_id": model_id,
        }

    def _format_response(self, packet: Dict[str, Any]) -> str:
        response = packet.get("response", "").strip()
        prediction = packet.get("prediction", "").strip()
        live_facts = packet.get("live_data", {}).get("facts", [])

        parts = [response]
        if prediction and prediction != "Not requested.":
            parts.append(f"Prediction:\n{prediction}")
        if live_facts:
            live_block = "\n".join(f"- {fact}" for fact in live_facts[:3])
            parts.append(f"Live Data:\n{live_block}")
        return "\n\n".join(part for part in parts if part)

    def _fallback_response(self, user_input: str, live_context: Dict[str, Any], model_error: Optional[str]) -> str:
        btc_price = live_context.get("btc_price_usd")
        if isinstance(btc_price, (int, float)):
            return (
                "Core models are temporarily unavailable, so here is a direct response using verified live data. "
                f"Bitcoin is currently ${btc_price:,.2f} USD."
            )
        lower = user_input.lower()
        if any(token in lower for token in ("hello", "hi", "hey")):
            return (
                "Aether is online in resilience mode. Remote model providers are unavailable right now, "
                "but the cockpit, memory, and deterministic fallback responses are still working."
            )
        if any(token in lower for token in ("purpose", "what can you do", "capabilities", "help")):
            return (
                "Aether is running in resilience mode. I can still track chat history, store preferences, "
                "summarize requests, and report verified live BTC data when the external feed is reachable."
            )
        if live_context.get("needs_live"):
            return (
                "I detected a live-data request, but the external feed did not return a verified value right now. "
                "Retrying shortly is recommended."
            )
        if model_error:
            summary = self._summarize_model_error(model_error)
            return (
                "The active model path failed, so I am running in resilience mode with a concise deterministic response. "
                f"Error detail: {summary}"
            )
        return "The core model path was unavailable, so I switched to resilience mode for this response."

    def _apply_backoff(self, candidate_key: str, error_text: str):
        state = self._model_state(candidate_key)
        provider = candidate_key.split("::", 1)[0]
        provider_state = self._provider_state(provider)
        lower = error_text.lower()
        now = time.time()
        state["failures"] += 1
        if "429" in lower or "too many requests" in lower:
            state["backoff_until"] = now + 45
            provider_state["backoff_until"] = now + 45
            return
        if "401" in lower or "403" in lower or "unauthorized" in lower or "forbidden" in lower:
            state["backoff_until"] = now + 60
            provider_state["backoff_until"] = now + 60
            return
        if "timed out" in lower or "timeout" in lower:
            state["backoff_until"] = now + 20
            return
        if "getaddrinfo failed" in lower or "name resolution" in lower:
            state["backoff_until"] = now + 20
            provider_state["backoff_until"] = now + 20
            return
        state["backoff_until"] = now + 10

    def _is_provider_wide_error(self, error_text: str) -> bool:
        lower = error_text.lower()
        return any(
            token in lower
            for token in (
                "429",
                "too many requests",
                "401",
                "403",
                "unauthorized",
                "forbidden",
                "getaddrinfo failed",
                "name resolution",
                "connection aborted",
                "connection refused",
                "ssl",
            )
        )

    def _summarize_model_error(self, error_text: str) -> str:
        lower = error_text.lower()
        if "no remote providers are configured" in lower:
            return "No provider API key is configured yet."
        if "429" in lower or "too many requests" in lower:
            return "Bytez is rate-limiting the current key right now."
        if "in backoff" in lower:
            return "The provider is cooling down after recent transport errors."
        if "timed out" in lower or "timeout" in lower:
            return "The model provider timed out before returning a result."
        if "getaddrinfo failed" in lower or "name resolution" in lower:
            return "The provider host could not be resolved from this environment."
        if "401" in lower or "403" in lower or "unauthorized" in lower or "forbidden" in lower:
            return "The configured provider key was rejected."
        return "The provider returned a transport or API error."

    def _blank_packet(self) -> Dict[str, Any]:
        return {
            "reasoning": "System ready.",
            "market_analysis": "Awaiting request.",
            "prediction": "Awaiting request.",
            "response": "OMNI_DISPLAY // READY",
            "live_data": {"facts": [], "needs_live": False, "errors": []},
            "latency_ms": 0,
            "model_error": None,
            "confidence": 50,
            "provider": self.active_provider,
            "model_id": self.active_model_id,
        }

    def _cache_key(self, user_input: str, live_context: Dict[str, Any]) -> str:
        btc_price = live_context.get("btc_price_usd")
        btc_key = f"{btc_price:.2f}" if isinstance(btc_price, (int, float)) else "none"
        model_key = f"{self.active_provider}:{self.active_model_id}"
        return f"{user_input.strip().lower()}|btc:{btc_key}|model:{model_key}"

    def _cache_response(self, cache_key: str, packet: Dict[str, Any], final_response: str):
        if len(self.response_cache) >= self.max_cache_size:
            oldest_key = next(iter(self.response_cache.keys()))
            self.response_cache.pop(oldest_key, None)
        self.response_cache[cache_key] = {"packet": dict(packet), "response": final_response}


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    brain = AetherBrain()

    async def test():
        print(await brain.think("Hello Aether! What is your purpose?"))

    asyncio.run(test())
