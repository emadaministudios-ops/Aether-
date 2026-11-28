import os
import logging
import subprocess
import json
import asyncio
from typing import List, Dict, Any, Optional, Callable
from abc import ABC, abstractmethod

class BaseTool(ABC):
    """The base interface for all Aether tools."""
    
    def __init__(self, name: str, description: str):
        self.name = name
        self.description = description
        self.logger = logging.getLogger(f"Tool_{name}")
        
    @abstractmethod
    async def execute(self, **kwargs) -> Any:
        """Executes the tool's core logic."""
        pass
        
    def get_schema(self) -> Dict[str, Any]:
        """Returns the tool's JSON schema for LLM tool calling."""
        return {
            "name": self.name,
            "description": self.description,
            "parameters": {
                "type": "object",
                "properties": {},
                "required": []
            }
        }

class TerminalTool(BaseTool):
    """A tool for executing system commands."""
    
    def __init__(self):
        super().__init__("terminal", "Executes system shell commands (PowerShell/Bash).")
        
    async def execute(self, command: str) -> str:
        self.logger.info(f"Executing: {command}")
        process = await asyncio.create_subprocess_shell(
            command,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE
        )
        stdout, stderr = await process.communicate()
        result = stdout.decode().strip() or stderr.decode().strip()
        return result or "Command executed successfully with no output."

class FileSystemTool(BaseTool):
    """A tool for interacting with the file system."""
    
    def __init__(self):
        super().__init__("file_system", "Reads, writes, and manages files and directories.")
        
    async def execute(self, action: str, path: str, content: Optional[str] = None) -> str:
        self.logger.info(f"Action: {action} on {path}")
        try:
            if action == "read":
                with open(path, 'r', encoding='utf-8') as f:
                    return f.read()
            elif action == "write":
                with open(path, 'w', encoding='utf-8') as f:
                    f.write(content or "")
                return f"Successfully wrote to {path}"
            elif action == "delete":
                if os.path.isdir(path):
                    import shutil
                    shutil.rmtree(path)
                else:
                    os.remove(path)
                return f"Successfully deleted {path}"
            else:
                return f"Unknown action: {action}"
        except Exception as e:
            return f"Error: {str(e)}"

class ToolManager:
    """Manages tool registration and dispatch."""
    
    def __init__(self):
        self.tools: Dict[str, BaseTool] = {}
        self.logger = logging.getLogger("ToolManager")
        
    def register_tool(self, tool: BaseTool):
        self.tools[tool.name] = tool
        self.logger.info(f"Registered tool: {tool.name}")
        
    async def call(self, tool_name: str, **kwargs) -> Any:
        if tool_name not in self.tools:
            return f"Error: Tool '{tool_name}' not found."
        return await self.tools[tool_name].execute(**kwargs)

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    manager = ToolManager()
    manager.register_tool(TerminalTool())
    manager.register_tool(FileSystemTool())
    
    async def test():
        res = await manager.call("terminal", command="dir")
        print(f"Result: {res[:100]}...")
        
    asyncio.run(test())
