# Aether Executive Intelligence System

Aether is a next-generation autonomous agent designed for high-level executive task management and reasoning.

## Core Features

- **Advanced Brain Engine**: Multi-modal reasoning using unified LLM interfaces.
- **Prediction Engine**: Probabilistic forecasts with confidence-aware market outlooks.
- **Live Data Resilience**: Verified live Bitcoin price fetch with safe fallback behavior when model or feed is unavailable.
- **Three-Tier Memory**:
    1.  **Short-term**: Instant session context.
    2.  **Working Memory**: Task-specific vector storage.
    3.  **Long-term Knowledge**: Persistent learning of user preferences and rules via SQLite.
- **Dynamic Tool Management**: 
    - **Terminal**: Direct system control.
    - **File System**: Comprehensive file and directory operations.
    - **Extensible Architecture**: Easily add new tools via the `BaseTool` class.
- **Modern Executive UI**: A beautiful dark-themed interface built with PySide6, featuring tool usage visualization and system health monitoring.

## How It Works

Aether operates on a **Think-Act-Observe** loop. When you provide an instruction, the **Brain** analyzes it against its **Memory** and chooses the appropriate **Tools** to execute. Each tool's output is observed and fed back into the reasoning process until the task is complete.

## How to Launch

1.  **Automatic Launch**: Run the `AetherLauncher.bat` file in the project directory.
2.  **Desktop Shortcut**: Run the `DeployAether.ps1` PowerShell script to create a **Launch Aether** shortcut on your Desktop.
3.  **Manual Launch**:
    ```bash
    pip install -r requirements.txt
    python main.py
    ```
4.  **Smoke Test Launch**:
    ```bash
    python main.py --smoke-test
    ```
    This opens the UI and auto-closes after a short delay to verify startup and display health.

## Project Structure

- `aether/brain.py`: The reasoning core.
- `aether/memory.py`: Persistent and episodic memory management.
- `aether/tools/`: The suite of capabilities available to Aether.
- `aether/ui/`: The PySide6-based graphical interface.
- `main.py`: The system integrator and entry point.
