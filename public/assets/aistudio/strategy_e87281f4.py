# strategy.py

import MetaTrader5 as mt5
import pandas as pd
from datetime import datetime

SYMBOLS = ["BTCUSDm", "PLTRm", "NVDAm"]
LOT = 0.01
SL_PIPS = 1000
TP_PIPS = 1000
MAGIC_NUMBER = 234000

def get_price(symbol):
    tick = mt5.symbol_info_tick(symbol)
    return tick.ask, tick.bid if tick else (None, None)

def place_order(symbol, direction):
    price, _ = get_price(symbol)
    if price is None:
        print(f"Price not available for {symbol}")
        return

    sl = price - SL_PIPS * 0.00001 if direction == "buy" else price + SL_PIPS * 0.00001
    tp = price + TP_PIPS * 0.00001 if direction == "buy" else price - TP_PIPS * 0.00001
    order_type = mt5.ORDER_TYPE_BUY if direction == "buy" else mt5.ORDER_TYPE_SELL

    request = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": symbol,
        "volume": LOT,
        "type": order_type,
        "price": price,
        "sl": sl,
        "tp": tp,
        "deviation": 10,
        "magic": MAGIC_NUMBER,
        "comment": f"AutoBot-{direction.upper()}",
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": mt5.ORDER_FILLING_IOC,
    }
    result = mt5.order_send(request)
    print(f"Order result for {symbol} ({direction}):", result)

def simple_strategy(prices):
    if prices is None or len(prices) == 0:
        return None
    df = pd.DataFrame(prices)
    if df.iloc[-1]["close"] > df.iloc[-1]["open"]:
        return "buy"
    elif df.iloc[-1]["close"] < df.iloc[-1]["open"]:
        return "sell"
    return None

def run():
    for symbol in SYMBOLS:
        prices = mt5.copy_rates_from_pos(symbol, mt5.TIMEFRAME_M5, 0, 10)
        direction = simple_strategy(prices)
        if direction:
            print(f"{datetime.now()} - Signal for {symbol}: {direction.upper()}")
            place_order(symbol, direction)
