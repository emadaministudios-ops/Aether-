import sys
import logging
import asyncio
import random
import html
from datetime import datetime
from typing import Dict, Any

from PySide6.QtWidgets import (
    QApplication,
    QMainWindow,
    QWidget,
    QVBoxLayout,
    QHBoxLayout,
    QTextEdit,
    QLineEdit,
    QPushButton,
    QLabel,
    QFrame,
    QListWidget,
    QListWidgetItem,
)
from PySide6.QtCore import Qt, QTimer, Signal, QObject, QThread
from PySide6.QtGui import QFont, QColor, QTextCursor, QPainter, QPen


class WorkerSignals(QObject):
    finished = Signal(str)
    error = Signal(str)


class BrainWorker(QThread):
    def __init__(self, brain, user_input):
        super().__init__()
        self.brain = brain
        self.user_input = user_input
        self.signals = WorkerSignals()

    def run(self):
        loop = asyncio.new_event_loop()
        try:
            asyncio.set_event_loop(loop)
            response = loop.run_until_complete(self.brain.think(self.user_input))
            self.signals.finished.emit(response)
        except Exception as exc:
            self.signals.error.emit(str(exc))
        finally:
            loop.close()


class MatrixFace(QWidget):
    """Matrix-style status orb."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setFixedSize(150, 150)
        self.timer = QTimer(self)
        self.timer.timeout.connect(self.update)
        self.mode = "idle"  # idle, thinking, unavailable
        self.chars = "0123456789ABCDEF"
        self._apply_refresh_rate()

    def set_mode(self, mode: str):
        self.mode = mode
        self._apply_refresh_rate()
        self.update()

    def _apply_refresh_rate(self):
        interval_ms = 180
        if self.mode == "thinking":
            interval_ms = 90
        elif self.mode == "unavailable":
            interval_ms = 260
        self.timer.start(interval_ms)

    def paintEvent(self, event):
        painter = QPainter(self)
        painter.setRenderHint(QPainter.Antialiasing)

        color = QColor("#35f0af")
        if self.mode == "thinking":
            color = QColor("#ffcf4d")
        elif self.mode == "unavailable":
            color = QColor("#ff6b6b")

        painter.setPen(QPen(color, 2))
        painter.drawEllipse(10, 10, 130, 130)

        painter.setFont(QFont("Consolas", 8))
        for col in range(10):
            x = 25 + col * 11
            y_start = 25 + random.randint(0, 10)
            for row in range(8):
                y = y_start + row * 12
                dist = ((x - 75) ** 2 + (y - 75) ** 2) ** 0.5
                if dist < 60:
                    alpha = 255 - int(row * 30)
                    painter.setPen(QColor(color.red(), color.green(), color.blue(), alpha))
                    painter.drawText(x, y, random.choice(self.chars))


class CognitiveMetric(QWidget):
    """Horizontal capability meter."""

    def __init__(self, label: str, value: int = 75, color: str = "#35f0af", parent=None):
        super().__init__(parent)
        self.label = label
        self.value = value
        self.color = QColor(color)
        self.setMinimumHeight(56)

    def set_value(self, value: int):
        self.value = max(0, min(100, int(value)))
        self.update()

    def paintEvent(self, event):
        painter = QPainter(self)
        painter.setRenderHint(QPainter.Antialiasing)

        painter.setPen(QColor("#95acc2"))
        painter.setFont(QFont("Segoe UI", 9, QFont.Bold))
        painter.drawText(0, 16, self.label)

        painter.setPen(Qt.NoPen)
        painter.setBrush(QColor("#0d1b2a"))
        painter.drawRoundedRect(0, 24, self.width(), 12, 6, 6)

        painter.setBrush(self.color)
        fill_width = int((self.value / 100.0) * self.width())
        painter.drawRoundedRect(0, 24, fill_width, 12, 6, 6)

        painter.setPen(self.color)
        painter.setFont(QFont("Consolas", 9))
        painter.drawText(self.width() - 36, 16, f"{self.value}%")


class AetherUI(QMainWindow):
    """Aether executive cockpit interface."""

    def __init__(self, brain=None, memory=None):
        super().__init__()
        self.brain = brain
        self.memory = memory
        self.user_name = self.memory.recall("user_prefs", "name") if self.memory else None
        if not self.user_name:
            self.user_name = "Executive"

        self.setWindowTitle("AETHER // Executive Intelligence Cockpit")
        self.setMinimumSize(1320, 820)
        self.logger = logging.getLogger("AetherUI")
        self.worker = None

        self.setStyleSheet(
            """
            QMainWindow {
                background-color: qlineargradient(x1:0,y1:0,x2:1,y2:1,
                                                  stop:0 #050c16, stop:1 #111f18);
            }
            QWidget {
                color: #d8f6e8;
                font-family: 'Segoe UI Variable', 'Segoe UI', sans-serif;
                font-size: 12px;
                background: transparent;
            }
            QFrame#CardFrame {
                background-color: rgba(9, 23, 37, 0.88);
                border: 1px solid #204561;
                border-radius: 12px;
            }
            QLabel#TitleLabel {
                font-size: 26px;
                font-weight: 700;
                letter-spacing: 1px;
                color: #35f0af;
            }
            QTextEdit#ChatDisplay {
                background-color: #07111d;
                border: 1px solid #234660;
                border-radius: 12px;
                padding: 12px;
                color: #d6ffe9;
                selection-background-color: #1e586f;
            }
            QTextEdit#OmniDisplay {
                background-color: #051013;
                border: 1px solid #2e6672;
                border-radius: 10px;
                padding: 10px;
                color: #bfffe6;
                font-family: 'Consolas', monospace;
                font-size: 11px;
            }
            QLineEdit {
                background-color: #081728;
                border: 1px solid #2e4f6f;
                border-radius: 10px;
                padding: 10px;
                color: #f0fff8;
                font-size: 14px;
            }
            QPushButton {
                background-color: #103953;
                border: 1px solid #2f85a8;
                border-radius: 10px;
                padding: 9px 15px;
                color: #d6fbff;
                font-weight: 600;
            }
            QPushButton:hover {
                background-color: #16638c;
                color: #ffffff;
            }
            QPushButton:pressed {
                background-color: #1b8fbf;
            }
            QListWidget {
                background-color: #07111d;
                border: 1px solid #21435e;
                border-radius: 10px;
                color: #c6e8f2;
            }
            QLabel#SectionLabel {
                color: #8fb8d3;
                font-size: 11px;
                font-weight: 700;
                letter-spacing: 0.7px;
            }
            QStatusBar {
                background-color: #05131f;
                color: #8eb2c9;
                border-top: 1px solid #204561;
            }
            """
        )

        self.setup_ui()
        self.load_history()

    def setup_ui(self):
        central_widget = QWidget()
        self.setCentralWidget(central_widget)
        main_layout = QHBoxLayout(central_widget)
        main_layout.setSpacing(18)
        main_layout.setContentsMargins(16, 16, 16, 16)

        # Left panel: chat
        left_panel = QFrame()
        left_panel.setObjectName("CardFrame")
        left_layout = QVBoxLayout(left_panel)
        left_layout.setSpacing(12)

        header_layout = QHBoxLayout()
        title_label = QLabel("AETHER // EXECUTIVE CORE")
        title_label.setObjectName("TitleLabel")
        header_layout.addWidget(title_label)
        header_layout.addStretch()

        self.reasoning_toggle = QPushButton("DETAILS: ON")
        self.reasoning_toggle.setCheckable(True)
        self.reasoning_toggle.setFixedWidth(120)
        self.reasoning_toggle.clicked.connect(self.toggle_reasoning_view)
        header_layout.addWidget(self.reasoning_toggle)
        left_layout.addLayout(header_layout)

        self.chat_display = QTextEdit()
        self.chat_display.setObjectName("ChatDisplay")
        self.chat_display.setReadOnly(True)
        self.chat_display.setPlaceholderText(f"READY // Welcome, {self.user_name}.")
        left_layout.addWidget(self.chat_display)

        input_layout = QHBoxLayout()
        self.input_field = QLineEdit()
        self.input_field.setPlaceholderText("Ask for analysis, prediction, live market data, or operations...")
        self.input_field.returnPressed.connect(self.handle_input)
        input_layout.addWidget(self.input_field)

        self.send_btn = QPushButton("EXECUTE")
        self.send_btn.clicked.connect(self.handle_input)
        input_layout.addWidget(self.send_btn)
        left_layout.addLayout(input_layout)

        main_layout.addWidget(left_panel, 3)

        # Middle panel: Omni display + metrics
        mid_panel = QFrame()
        mid_panel.setObjectName("CardFrame")
        mid_layout = QVBoxLayout(mid_panel)
        mid_layout.setSpacing(12)

        self.face = MatrixFace()
        mid_layout.addWidget(self.face, 0, Qt.AlignCenter)

        omni_label = QLabel("OMNI_DISPLAY")
        omni_label.setObjectName("SectionLabel")
        mid_layout.addWidget(omni_label)

        self.display_screen = QTextEdit()
        self.display_screen.setObjectName("OmniDisplay")
        self.display_screen.setReadOnly(True)
        self.display_screen.setMinimumHeight(270)
        mid_layout.addWidget(self.display_screen)

        metrics_label = QLabel("COGNITIVE CAPABILITIES")
        metrics_label.setObjectName("SectionLabel")
        mid_layout.addWidget(metrics_label)

        self.metrics_container = QWidget()
        metrics_layout = QVBoxLayout(self.metrics_container)
        metrics_layout.setContentsMargins(0, 0, 0, 0)
        metrics_layout.setSpacing(2)

        self.metric_reasoning = CognitiveMetric("REASONING_LOGIC", 90, "#35f0af")
        self.metric_market = CognitiveMetric("MARKET_ANALYSIS", 84, "#58c7ff")
        self.metric_prediction = CognitiveMetric("PREDICTION_ENGINE", 88, "#ffd166")
        self.metric_adaptation = CognitiveMetric("ADAPTATION", 76, "#7ce0a6")

        metrics_layout.addWidget(self.metric_reasoning)
        metrics_layout.addWidget(self.metric_market)
        metrics_layout.addWidget(self.metric_prediction)
        metrics_layout.addWidget(self.metric_adaptation)
        mid_layout.addWidget(self.metrics_container)

        main_layout.addWidget(mid_panel, 2)

        # Right panel: logs and integrations
        self.right_panel = QFrame()
        self.right_panel.setObjectName("CardFrame")
        right_layout = QVBoxLayout(self.right_panel)
        right_layout.setSpacing(10)

        tool_label = QLabel("TOOL ACTIVITY")
        tool_label.setObjectName("SectionLabel")
        right_layout.addWidget(tool_label)

        self.tool_log = QListWidget()
        self.tool_log.setToolTip("Live tool execution stream.")
        right_layout.addWidget(self.tool_log)

        int_label = QLabel("INTEGRATION HUB")
        int_label.setObjectName("SectionLabel")
        right_layout.addWidget(int_label)

        self.int_hub = QListWidget()
        self.int_hub.setMinimumHeight(140)
        right_layout.addWidget(self.int_hub)
        self.update_integration_list()

        forget_btn = QPushButton("FORGET SELECTED")
        forget_btn.clicked.connect(self.forget_integration)
        right_layout.addWidget(forget_btn)

        status_label = QLabel("SYSTEM STATUS")
        status_label.setObjectName("SectionLabel")
        right_layout.addWidget(status_label)

        status_frame = QFrame()
        status_frame.setObjectName("CardFrame")
        status_layout = QVBoxLayout(status_frame)
        status_layout.setSpacing(4)

        self.status_display = QLabel("● SYSTEM_READY")
        self.status_display.setStyleSheet("color: #35f0af; font-weight: 700;")
        status_layout.addWidget(self.status_display)

        model_name = self.brain.model_id if self.brain else "N/A"
        self.model_display = QLabel(f"CORE: {model_name}")
        self.model_display.setStyleSheet("color: #91b8cd; font-size: 11px;")
        status_layout.addWidget(self.model_display)

        self.latency_display = QLabel("LATENCY: -- ms")
        self.latency_display.setStyleSheet("color: #91b8cd; font-size: 11px;")
        status_layout.addWidget(self.latency_display)

        right_layout.addWidget(status_frame)
        right_layout.addStretch(1)
        main_layout.addWidget(self.right_panel, 1)

        self.statusBar().showMessage("AETHER // READY")
        self.update_omni_display(mode="ready")

    def load_history(self):
        if not self.memory:
            return
        history = self.memory.get_chat_history(limit=50)
        for msg in history:
            self.append_chat_raw(msg["role"].capitalize(), msg["content"])

    def handle_input(self):
        if self.worker and self.worker.isRunning():
            self.statusBar().showMessage("AETHER // WAITING FOR CURRENT TASK")
            return

        text = self.input_field.text().strip()
        if not text:
            return

        self.input_field.clear()
        self.append_chat("User", text)
        self.face.set_mode("thinking")
        self.set_thinking_status(True)
        self.update_omni_display(mode="thinking")

        if self.memory:
            self.memory.save_chat("user", text)
            if "my name is " in text.lower():
                name = text.lower().split("my name is ")[1].split()[0].capitalize()
                self.memory.remember("user_prefs", "name", name)
                self.user_name = name

        if self.brain:
            self.worker = BrainWorker(self.brain, text)
            self.worker.signals.finished.connect(self.on_brain_response)
            self.worker.signals.error.connect(self.on_brain_error)
            self.worker.finished.connect(self.worker.deleteLater)
            self.worker.start()

    def on_brain_response(self, response: str):
        self.append_chat("Aether", response)
        if self.memory:
            self.memory.save_chat("assistant", response)
        self.face.set_mode("idle")
        self.set_thinking_status(False)
        self.log_tool_usage("Brain", "Inference and synthesis completed.")
        self.update_omni_display(mode="response")
        self.update_metrics_from_packet()
        self.worker = None

    def on_brain_error(self, error: str):
        self.append_chat("System", f"CRITICAL_ERROR: {error}")
        self.face.set_mode("unavailable")
        self.set_thinking_status(False)
        self.update_omni_display(mode="error", error=error)
        self.log_tool_usage("System", f"Brain worker returned an execution error: {error}")
        self.worker = None

    def set_thinking_status(self, thinking: bool):
        if thinking:
            self.status_display.setText("○ PROCESSING...")
            self.status_display.setStyleSheet("color: #ffd166; font-weight: 700;")
            self.send_btn.setEnabled(False)
            self.input_field.setEnabled(False)
            self.statusBar().showMessage("AETHER // THINKING")
        else:
            self.status_display.setText("● SYSTEM_READY")
            self.status_display.setStyleSheet("color: #35f0af; font-weight: 700;")
            self.send_btn.setEnabled(True)
            self.input_field.setEnabled(True)
            self.input_field.setFocus()
            self.statusBar().showMessage("AETHER // READY")

    def toggle_reasoning_view(self):
        is_compact = self.reasoning_toggle.isChecked()
        visible = not is_compact
        self.right_panel.setVisible(visible)
        self.metrics_container.setVisible(visible)
        self.reasoning_toggle.setText("DETAILS: OFF" if is_compact else "DETAILS: ON")

    def append_chat(self, sender: str, message: str):
        color = "#35f0af" if sender == "Aether" else "#ffffff"
        if sender == "System":
            color = "#ff6b6b"
        sender_html = f'<b style="color: {color};">{sender.upper()}:</b>'
        safe_message = html.escape(message).replace("\n", "<br>")
        self.chat_display.append(f"{sender_html} {safe_message}<br>")
        self.chat_display.moveCursor(QTextCursor.End)

    def append_chat_raw(self, sender: str, message: str):
        self.append_chat(sender, message)

    def log_tool_usage(self, tool_name: str, activity: str):
        item = QListWidgetItem(f"[{tool_name.upper()}] {activity}")
        item.setFont(QFont("Consolas", 8))
        self.tool_log.insertItem(0, item)
        while self.tool_log.count() > 120:
            self.tool_log.takeItem(self.tool_log.count() - 1)

    def update_integration_list(self):
        self.int_hub.clear()
        if not self.memory:
            return
        integrations = self.memory.get_integrations()
        for integration in integrations:
            app_name = integration["app_name"].upper()
            status = integration["status"].upper()
            item = QListWidgetItem(f"{app_name} // {status}")
            item.setData(Qt.UserRole, integration["app_name"])
            self.int_hub.addItem(item)

    def forget_integration(self):
        current = self.int_hub.currentItem()
        if not current or not self.memory:
            return
        app_name = current.data(Qt.UserRole) or current.text().split(" // ")[0].strip()
        self.memory.remove_integration(app_name)
        self.update_integration_list()
        self.log_tool_usage("Security", f"Erased credentials for {app_name}.")

    def update_omni_display(self, mode: str = "ready", error: str = ""):
        if mode == "thinking":
            stamp = datetime.now().strftime("%H:%M:%S")
            self.display_screen.setHtml(
                "<b style='color:#ffd166;'>PROCESSING REQUEST</b><br>"
                f"<span style='color:#9cc2d6;'>Timestamp: {stamp}</span><br><br>"
                "<span style='color:#b6ebff;'>- Building context</span><br>"
                "<span style='color:#b6ebff;'>- Running reasoning loop</span><br>"
                "<span style='color:#b6ebff;'>- Preparing prediction signal</span>"
            )
            return

        if mode == "error":
            escaped_error = html.escape(error)
            self.display_screen.setHtml(
                "<b style='color:#ff6b6b;'>SYSTEM ERROR</b><br>"
                f"<span style='color:#ffd8d8;'>{escaped_error}</span>"
            )
            return

        if mode == "ready":
            self.display_screen.setHtml(
                "<b style='color:#35f0af;'>OMNI DISPLAY READY</b><br>"
                "<span style='color:#9bc8d6;'>Reasoning, market analysis, and prediction output will appear here.</span>"
            )
            return

        packet = self._get_packet()
        reasoning = html.escape(packet.get("reasoning", "No reasoning available."))
        market = html.escape(packet.get("market_analysis", "No market analysis available."))
        prediction = html.escape(packet.get("prediction", "No prediction available."))
        confidence = packet.get("confidence", "--")
        latency_ms = packet.get("latency_ms", 0)
        provider = str(packet.get("provider", "core")).upper()
        model_id = str(packet.get("model_id", "N/A"))

        live_facts = packet.get("live_data", {}).get("facts", [])
        if live_facts:
            live_block = "<br>".join(f"• {html.escape(fact)}" for fact in live_facts[:3])
        else:
            live_block = "• No live data probe for this request."

        self.latency_display.setText(f"LATENCY: {latency_ms} ms")
        self.model_display.setText(f"CORE: {provider} // {model_id}")
        self.display_screen.setHtml(
            "<b style='color:#35f0af;'>REASONING</b><br>"
            f"<span style='color:#d8f6e8;'>{reasoning}</span><br><br>"
            "<b style='color:#58c7ff;'>MARKET_ANALYSIS</b><br>"
            f"<span style='color:#d2efff;'>{market}</span><br><br>"
            "<b style='color:#ffd166;'>PREDICTION</b><br>"
            f"<span style='color:#fff0bf;'>{prediction}</span><br><br>"
            "<b style='color:#7ce0a6;'>LIVE_CONTEXT</b><br>"
            f"<span style='color:#cff3df;'>{live_block}</span><br><br>"
            f"<span style='color:#9cc2d6;'>Confidence: {confidence}% | Latency: {latency_ms} ms</span>"
        )

    def update_metrics_from_packet(self):
        packet = self._get_packet()
        confidence = int(packet.get("confidence", 50))
        latency_ms = int(packet.get("latency_ms", 0))
        has_live = bool(packet.get("live_data", {}).get("facts", []))
        prediction_text = str(packet.get("prediction", "")).lower()

        reasoning_score = max(40, min(99, confidence + 8))
        market_score = 90 if has_live else 70
        prediction_score = 88 if prediction_text and prediction_text != "not requested." else 64

        adaptation_score = 75
        if latency_ms > 2500:
            adaptation_score = 68
        elif latency_ms < 1200 and confidence >= 58:
            adaptation_score = 82

        self.metric_reasoning.set_value(reasoning_score)
        self.metric_market.set_value(market_score)
        self.metric_prediction.set_value(prediction_score)
        self.metric_adaptation.set_value(adaptation_score)

    def _get_packet(self) -> Dict[str, Any]:
        if self.brain and hasattr(self.brain, "get_last_packet"):
            return self.brain.get_last_packet() or {}
        return {}


if __name__ == "__main__":
    app = QApplication(sys.argv)
    window = AetherUI()
    window.show()
    sys.exit(app.exec())
