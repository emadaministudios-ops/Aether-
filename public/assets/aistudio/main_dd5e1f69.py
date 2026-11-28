import sys
import argparse
import logging
from PySide6.QtWidgets import QApplication
from PySide6.QtCore import QTimer
from aether.brain import AetherBrain
from aether.memory import AetherMemory
from aether.tools.manager import ToolManager, TerminalTool, FileSystemTool
from aether.ui.main_window import AetherUI

class AetherSystem:
    """The complete Aether system integrator."""
    
    def __init__(self, smoke_test: bool = False):
        self.setup_logging()
        self.logger = logging.getLogger("AetherSystem")
        self.smoke_test = smoke_test
        
        # Initialize Core Components
        self.memory = AetherMemory(storage_dir="data")
        self.brain = AetherBrain()
        self.tools = ToolManager()
        
        # Register default tools
        self.tools.register_tool(TerminalTool())
        self.tools.register_tool(FileSystemTool())
        self._register_brain_tools()
        
        # Initialize UI
        self.app = QApplication(sys.argv)
        self.ui = AetherUI(brain=self.brain, memory=self.memory)

    def _register_brain_tools(self):
        """Exposes registered tools to the brain context."""
        for name, tool in self.tools.tools.items():
            self.brain.register_tool(name, tool.execute, tool.get_schema())
        
    def setup_logging(self):
        logging.basicConfig(
            level=logging.INFO,
            format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
            handlers=[
                logging.FileHandler("aether_system.log"),
                logging.StreamHandler(sys.stdout)
            ]
        )

    def run(self):
        """Starts the Aether system."""
        self.logger.info("Aether Executive System Initializing...")
        self.ui.show()
        if self.smoke_test:
            self.logger.info("Running in smoke-test mode; UI will auto-close.")
            QTimer.singleShot(2000, self.app.quit)
        return self.app.exec()

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Launch Aether Executive Intelligence System.")
    parser.add_argument(
        "--smoke-test",
        action="store_true",
        help="Launch UI and auto-exit after a short delay for validation checks.",
    )
    args = parser.parse_args()

    system = AetherSystem(smoke_test=args.smoke_test)
    sys.exit(system.run())
