# main.py

import config
import strategy
import MetaTrader5 as mt5
import time
from datetime import datetime

def connect():
    if not mt5.initialize(server=config.server, login=int(config.account), password=config.password):
        print("Failed to connect:", mt5.last_error())
        quit()
    print(f"[{datetime.now()}] Connected to Exness MT5")

def main():
    connect()
    while True:
        print(f"[{datetime.now()}] Running strategy check...")
        strategy.run()
        time.sleep(300)  # Run every 5 minutes

if __name__ == "__main__":
    main()
