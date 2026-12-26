# AirNova

AirNova is a real time, offline hand gesture drawing app built with Python, OpenCV, MediaPipe, and NumPy. It uses your laptop webcam to track your hand and lets you draw, spray paint, erase, and place shapes in mid air. No browser or internet is needed after installing the packages.

## Features
- Side by side view with a white canvas on the left and your live mirrored camera on the right.
- 1 finger (index) to hover and pick colors, palettes, tools, undo, clear, and move the brush size slider.
- 2 fingers (index and middle) to draw, spray paint, write, and place shapes.
- Closed fist to erase strokes.
- Open palm to lift the pen and move freely.
- Tools: Pen, Spray, Line, Circle, Square, Triangle, and Star.
- 3 color palettes: Atelier (starts with Black and Rose Pink), Vivid, and Pastel.
- Brush size slider from 2px to 40px controlled directly with your finger.
- Undo and Clear buttons on screen plus keyboard shortcuts.

## Setup and Run
1. Install Python 3.11 or 3.12 from https://www.python.org/downloads/ (on Windows, check "Add python.exe to PATH").
2. Download or clone this repo and open a terminal inside the folder:
```bash
pip install -r requirements.txt
python airnova.py
```

## Keyboard Shortcuts
- Z: Undo last stroke
- C: Clear canvas
- Q: Quit
