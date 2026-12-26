import math
import random
import time
from collections import Counter

import cv2
import mediapipe as mp
import numpy as np

# 3 Color Palettes (BGR format for OpenCV)
PALETTES = [
    (
        "Atelier",
        [
            ("Black", (0, 0, 0)),
            ("Rose Pink", (119, 39, 219)),
            ("Garnet", (43, 42, 158)),
            ("Forest", (69, 90, 45)),
            ("Prussian", (95, 58, 30)),
        ],
    ),
    (
        "Vivid",
        [
            ("Blue", (216, 78, 29)),
            ("Green", (61, 128, 21)),
            ("Red", (38, 38, 220)),
            ("Gold", (8, 179, 234)),
            ("Plum", (206, 34, 126)),
        ],
    ),
    (
        "Pastel",
        [
            ("Slate", (105, 85, 71)),
            ("Rose", (138, 122, 225)),
            ("Sage", (128, 144, 107)),
            ("Sand", (115, 163, 212)),
            ("Mist", (184, 141, 91)),
        ],
    ),
]

TOOLS = ["pen", "spray", "line", "circle", "square", "triangle", "star"]
TOOL_LABELS = {
    "pen": "P",
    "spray": "Sp",
    "line": "/",
    "circle": "O",
    "square": "[]",
    "triangle": "/\\",
    "star": "*",
}

# Settings
DWELL_SECONDS = 0.55
COOLDOWN_SECONDS = 0.70
MAX_UNDO = 30
BRUSH_MIN, BRUSH_MAX = 2, 40


def dist(p1, p2):
    return math.hypot(p1.x - p2.x, p1.y - p2.y)


def joint_straightness(prev_lm, mid_lm, next_lm):
    v1x, v1y = mid_lm.x - prev_lm.x, mid_lm.y - prev_lm.y
    v2x, v2y = next_lm.x - mid_lm.x, next_lm.y - mid_lm.y
    m1 = math.hypot(v1x, v1y)
    m2 = math.hypot(v2x, v2y)
    if m1 < 1e-5 or m2 < 1e-5:
        return 0.0
    return (v1x * v2x + v1y * v2y) / (m1 * m2)


def finger_score(lms, mcp_i, pip_i, tip_i):
    wrist = lms[0]
    tip_d = dist(lms[tip_i], wrist)
    pip_d = dist(lms[pip_i], wrist)
    mcp_d = max(dist(lms[mcp_i], wrist), 0.04)
    ratio = tip_d / mcp_d
    straight = joint_straightness(lms[mcp_i], lms[pip_i], lms[tip_i])
    bonus = 0.14 if tip_d > pip_d * 1.02 else -0.22
    return ratio + straight * 0.35 + bonus


def classify_gesture(lms):
    idx_s = finger_score(lms, 5, 6, 8)
    mid_s = finger_score(lms, 9, 10, 12)
    rng_s = finger_score(lms, 13, 14, 16)
    pnk_s = finger_score(lms, 17, 18, 20)

    th = 1.55
    idx_up = idx_s > th
    mid_up = mid_s > th
    rng_up = rng_s > th
    pnk_up = pnk_s > th
    ext_count = int(idx_up) + int(mid_up) + int(rng_up) + int(pnk_up)

    if idx_up and not rng_up and not pnk_up and (not mid_up or idx_s - mid_s > 0.36):
        return "select", lms[8].x, lms[8].y
    elif idx_up and mid_up and not rng_up and not pnk_up and mid_s > 1.48:
        cx = lms[8].x * 0.65 + lms[12].x * 0.35
        cy = lms[8].y * 0.65 + lms[12].y * 0.35
        return "draw", cx, cy
    elif ext_count == 0 and idx_s < 1.5 and mid_s < 1.5 and rng_s < 1.5 and pnk_s < 1.5:
        cx = (lms[0].x + lms[5].x + lms[9].x + lms[13].x) / 4.0
        cy = (lms[0].y + lms[5].y + lms[9].y + lms[13].y) / 4.0
        return "erase", cx, cy
    else:
        return "pause", lms[9].x, lms[9].y


class GestureStabilizer:
    def __init__(self, window=4):
        self.window = window
        self.buf = []
        self.current = "none"

    def update(self, nxt):
        if nxt == "none":
            self.buf.clear()
            self.current = "none"
            return "none"
        self.buf.append(nxt)
        if len(self.buf) > self.window:
            self.buf.pop(0)
        if self.current == "none":
            self.current = nxt
            return nxt
        needed = max(2, math.ceil(len(self.buf) * 0.6))
        for g, c in Counter(self.buf).items():
            if c >= needed:
                self.current = g
                break
        return self.current


class CursorSmoother:
    def __init__(self):
        self.x = None
        self.y = None

    def smooth(self, rx, ry):
        if self.x is None:
            self.x, self.y = rx, ry
            return rx, ry
        delta = math.hypot(rx - self.x, ry - self.y)
        alpha = min(0.78, max(0.24, delta / 65.0))
        self.x += (rx - self.x) * alpha
        self.y += (ry - self.y) * alpha
        return int(self.x), int(self.y)

    def reset(self):
        self.x = None
        self.y = None


def draw_shape(img, tool, p1, p2, color, size):
    x1, y1 = p1
    x2, y2 = p2
    thick = max(2, int(size * 0.85))
    if tool == "line":
        cv2.line(img, p1, p2, color, thick, cv2.LINE_AA)
    elif tool == "circle":
        cx, cy = (x1 + x2) // 2, (y1 + y2) // 2
        rx, ry = max(2, abs(x2 - x1) // 2), max(2, abs(y2 - y1) // 2)
        cv2.ellipse(img, (cx, cy), (rx, ry), 0, 0, 360, color, thick, cv2.LINE_AA)
    elif tool == "square":
        cv2.rectangle(img, (min(x1, x2), min(y1, y2)), (max(x1, x2), max(y1, y2)), color, thick, cv2.LINE_AA)
    elif tool == "triangle":
        left, right = min(x1, x2), max(x1, x2)
        top, bottom = min(y1, y2), max(y1, y2)
        pts = np.array([[(left + right) // 2, top], [right, bottom], [left, bottom]], dtype=np.int32)
        cv2.polylines(img, [pts], True, color, thick, cv2.LINE_AA)
    elif tool == "star":
        cx, cy = (x1 + x2) // 2, (y1 + y2) // 2
        outer_r = max(8, math.hypot(x2 - x1, y2 - y1) / 2.0)
        inner_r = outer_r * 0.44
        pts = []
        for i in range(10):
            ang = i * math.pi / 5.0 - math.pi / 2.0
            r = outer_r if i % 2 == 0 else inner_r
            pts.append([int(cx + math.cos(ang) * r), int(cy + math.sin(ang) * r)])
        cv2.polylines(img, [np.array(pts, dtype=np.int32)], True, color, thick, cv2.LINE_AA)


def spray_dots(img, pt, color, size):
    radius = size * 2.2
    for _ in range(14):
        ang = random.uniform(0, 2 * math.pi)
        r = (random.random() ** 0.72) * radius
        px = int(pt[0] + math.cos(ang) * r)
        py = int(pt[1] + math.sin(ang) * r)
        dr = max(1, int(random.random() * size * 0.25))
        cv2.circle(img, (px, py), dr, color, -1, cv2.LINE_AA)


def is_shape(tool):
    return tool in ("line", "circle", "square", "triangle", "star")


def build_ui_targets(w, h):
    targets = []
    # Left rail: 5 colors + Palette (Pa) + Undo (U) + Clear (C)
    left_x = 28
    left_items = [
        ("color-0", "color"), ("color-1", "color"), ("color-2", "color"),
        ("color-3", "color"), ("color-4", "color"),
        ("palette", "action"), ("undo", "action"), ("clear", "action"),
    ]
    step_l = 38
    start_l = (h - (len(left_items) - 1) * step_l) // 2
    for i, (tid, kind) in enumerate(left_items):
        targets.append((tid, kind, left_x, start_l + i * step_l, 15))

    # Right rail: 7 tools
    right_x = w - 28
    step_r = 40
    start_r = (h - (len(TOOLS) - 1) * step_r) // 2
    for i, tool in enumerate(TOOLS):
        targets.append((f"tool-{tool}", "tool", right_x, start_r + i * step_r, 16))

    # Bottom slider bounds
    slider_x1 = w // 2 - 90
    slider_x2 = w // 2 + 90
    slider_y = h - 26
    return targets, (slider_x1, slider_y, slider_x2, slider_y)


def main():
    mp_hands = mp.solutions.hands
    mp_draw = mp.solutions.drawing_utils
    hands = mp_hands.Hands(
        max_num_hands=1,
        min_detection_confidence=0.45,
        min_tracking_confidence=0.45,
    )

    cap = cv2.VideoCapture(0)
    if not cap.isOpened():
        print("Error: Could not open webcam. Check permissions or close other camera apps.")
        return

    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)

    ret, first_frame = cap.read()
    if not ret:
        print("Error: Could not read frame from webcam.")
        cap.release()
        return

    h, w = first_frame.shape[:2]
    canvas = np.ones((h, w, 3), dtype=np.uint8) * 255
    undo_stack = []

    palette_idx = 0
    selected_color = PALETTES[0][1][0][1]
    selected_tool = "pen"
    brush_size = 10

    stabilizer = GestureStabilizer(4)
    smoother = CursorSmoother()

    prev_pt = None
    shape_start = None
    shape_end = None
    stroke_saved = False

    dwell_id = None
    dwell_start = 0.0
    dwell_cooldown_until = 0.0

    targets, slider = build_ui_targets(w, h)
    sx1, sy, sx2, _ = slider

    def save_undo():
        undo_stack.append(canvas.copy())
        if len(undo_stack) > MAX_UNDO:
            undo_stack.pop(0)

    def perform_action(tid):
        nonlocal palette_idx, selected_color, selected_tool
        if tid.startswith("color-"):
            idx = int(tid.split("-")[1])
            selected_color = PALETTES[palette_idx][1][idx][1]
        elif tid == "palette":
            palette_idx = (palette_idx + 1) % len(PALETTES)
            selected_color = PALETTES[palette_idx][1][0][1]
        elif tid == "undo":
            if undo_stack:
                canvas[:] = undo_stack.pop()
        elif tid == "clear":
            save_undo()
            canvas[:] = 255
        elif tid.startswith("tool-"):
            selected_tool = tid.replace("tool-", "")

    def commit_shape():
        nonlocal shape_start, shape_end, stroke_saved
        if shape_start and shape_end and math.hypot(shape_end[0] - shape_start[0], shape_end[1] - shape_start[1]) > 12:
            save_undo()
            draw_shape(canvas, selected_tool, shape_start, shape_end, selected_color, brush_size)
        shape_start = None
        shape_end = None
        stroke_saved = False

    while True:
        ret, frame = cap.read()
        if not ret:
            break

        frame = cv2.flip(frame, 1)
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        result = hands.process(rgb)

        cam_view = frame.copy()
        now = time.time()
        hovered_id = None
        dwell_prog = 0.0
        cursor = None
        gesture = "none"

        if result.multi_hand_landmarks:
            hand_lms = result.multi_hand_landmarks[0]
            lms = hand_lms.landmark
            raw_g, rx, ry = classify_gesture(lms)
            gesture = stabilizer.update(raw_g)
            cx, cy = smoother.smooth(rx * w, ry * h)
            cursor = (max(0, min(w - 1, cx)), max(0, min(h - 1, cy)))

            mp_draw.draw_landmarks(
                cam_view,
                hand_lms,
                mp_hands.HAND_CONNECTIONS,
                mp_draw.DrawingSpec(color=(255, 255, 255), thickness=1, circle_radius=2),
                mp_draw.DrawingSpec(color=(220, 200, 240), thickness=1),
            )

            if gesture == "select":
                if is_shape(selected_tool):
                    commit_shape()
                prev_pt = None
                stroke_saved = False

                # Brush size slider scrubbing with 1 finger
                if sx1 - 8 <= cursor[0] <= sx2 + 8 and sy - 20 <= cursor[1] <= sy + 20:
                    t = max(0.0, min(1.0, (cursor[0] - sx1) / max(1, sx2 - sx1)))
                    brush_size = int(round(BRUSH_MIN + t * (BRUSH_MAX - BRUSH_MIN)))
                    dwell_id = None
                else:
                    matched = None
                    for tid, _, tx, ty, tr in targets:
                        if math.hypot(cursor[0] - tx, cursor[1] - ty) <= tr + 10:
                            matched = tid
                            break
                    if matched:
                        hovered_id = matched
                        if dwell_id != matched:
                            dwell_id = matched
                            dwell_start = now
                        if now >= dwell_cooldown_until:
                            dwell_prog = min(1.0, (now - dwell_start) / DWELL_SECONDS)
                            if dwell_prog >= 1.0:
                                perform_action(matched)
                                dwell_cooldown_until = now + COOLDOWN_SECONDS
                                dwell_start = now
                    else:
                        dwell_id = None

            elif gesture == "draw":
                dwell_id = None
                if is_shape(selected_tool):
                    if shape_start is None:
                        shape_start = cursor
                    shape_end = cursor
                else:
                    if not stroke_saved:
                        save_undo()
                        stroke_saved = True
                    if selected_tool == "spray":
                        spray_dots(canvas, cursor, selected_color, brush_size)
                    else:
                        if prev_pt is None:
                            cv2.circle(canvas, cursor, max(1, brush_size // 2), selected_color, -1, cv2.LINE_AA)
                        else:
                            cv2.line(canvas, prev_pt, cursor, selected_color, brush_size, cv2.LINE_AA)
                        prev_pt = cursor

            elif gesture == "erase":
                dwell_id = None
                if is_shape(selected_tool):
                    commit_shape()
                if not stroke_saved:
                    save_undo()
                    stroke_saved = True
                er = int(brush_size * 1.9)
                if prev_pt is None:
                    cv2.circle(canvas, cursor, er, (255, 255, 255), -1)
                else:
                    cv2.line(canvas, prev_pt, cursor, (255, 255, 255), er * 2)
                prev_pt = cursor

            else:
                dwell_id = None
                if is_shape(selected_tool):
                    commit_shape()
                prev_pt = None
                stroke_saved = False
        else:
            stabilizer.update("none")
            smoother.reset()
            dwell_id = None
            if is_shape(selected_tool):
                commit_shape()
            prev_pt = None
            stroke_saved = False

        # Composite artwork onto both left white canvas and right camera view
        canvas_view = canvas.copy()
        if shape_start and shape_end and is_shape(selected_tool):
            draw_shape(canvas_view, selected_tool, shape_start, shape_end, selected_color, brush_size)

        gray = cv2.cvtColor(canvas_view, cv2.COLOR_BGR2GRAY)
        _, mask = cv2.threshold(gray, 252, 255, cv2.THRESH_BINARY_INV)
        cam_view[mask > 0] = canvas_view[mask > 0]

        # Draw side rails (translucent pill backdrops)
        overlay = cam_view.copy()
        cv2.rectangle(overlay, (8, targets[0][3] - 24), (48, targets[7][3] + 24), (255, 255, 255), -1)
        cv2.rectangle(overlay, (w - 48, targets[8][3] - 24), (w - 8, targets[-1][3] + 24), (255, 255, 255), -1)
        cv2.rectangle(overlay, (sx1 - 36, sy - 16), (sx2 + 44, sy + 16), (255, 255, 255), -1)
        cv2.addWeighted(overlay, 0.85, cam_view, 0.15, 0, cam_view)

        # Draw Left Rail buttons
        swatches = PALETTES[palette_idx][1]
        for tid, kind, tx, ty, tr in targets:
            is_hov = tid == hovered_id
            if kind == "color":
                idx = int(tid.split("-")[1])
                bgr = swatches[idx][1]
                cv2.circle(cam_view, (tx, ty), tr - 2, bgr, -1, cv2.LINE_AA)
                if bgr == selected_color:
                    cv2.circle(cam_view, (tx, ty), tr + 1, (219, 39, 119), 2, cv2.LINE_AA)
                elif is_hov:
                    cv2.circle(cam_view, (tx, ty), tr + 1, (211, 38, 192), 2, cv2.LINE_AA)
                else:
                    cv2.circle(cam_view, (tx, ty), tr - 2, (160, 160, 160), 1, cv2.LINE_AA)
            elif kind == "action":
                lbl = "Pa" if tid == "palette" else ("U" if tid == "undo" else "C")
                col = (72, 29, 225) if tid == "clear" else (43, 23, 21)
                if is_hov:
                    cv2.circle(cam_view, (tx, ty), tr, (236, 190, 225), -1, cv2.LINE_AA)
                cv2.putText(cam_view, lbl, (tx - 9, ty + 5), cv2.FONT_HERSHEY_SIMPLEX, 0.48, col, 2, cv2.LINE_AA)
            elif kind == "tool":
                tname = tid.replace("tool-", "")
                active = tname == selected_tool
                if active:
                    cv2.circle(cam_view, (tx, ty), tr - 1, (153, 39, 219), -1, cv2.LINE_AA)
                    tcol = (255, 255, 255)
                elif is_hov:
                    cv2.circle(cam_view, (tx, ty), tr - 1, (236, 190, 225), -1, cv2.LINE_AA)
                    tcol = (43, 23, 21)
                else:
                    tcol = (80, 80, 95)
                lbl = TOOL_LABELS[tname]
                cv2.putText(cam_view, lbl, (tx - 7 * len(lbl) // 2 - 2, ty + 5), cv2.FONT_HERSHEY_SIMPLEX, 0.45, tcol, 2, cv2.LINE_AA)

        # Draw Bottom Brush Size Slider
        frac = (brush_size - BRUSH_MIN) / float(BRUSH_MAX - BRUSH_MIN)
        knob_x = int(sx1 + frac * (sx2 - sx1))
        cv2.circle(cam_view, (sx1 - 20, sy), max(3, int(brush_size * 0.25)), selected_color, -1, cv2.LINE_AA)
        cv2.line(cam_view, (sx1, sy), (sx2, sy), (190, 190, 200), 4, cv2.LINE_AA)
        cv2.line(cam_view, (sx1, sy), (knob_x, sy), (119, 39, 219), 4, cv2.LINE_AA)
        cv2.circle(cam_view, (knob_x, sy), 7, (255, 255, 255), -1, cv2.LINE_AA)
        cv2.circle(cam_view, (knob_x, sy), 7, (119, 39, 219), 2, cv2.LINE_AA)
        cv2.putText(cam_view, f"{brush_size}px", (sx2 + 10, sy + 4), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (43, 23, 21), 1, cv2.LINE_AA)

        # Draw fingertip cursor on both panes
        if cursor:
            for pane, is_white in ((canvas_view, True), (cam_view, False)):
                if gesture == "draw":
                    r = max(4, brush_size // 2)
                    ring = (40, 40, 40) if is_white else (255, 255, 255)
                    cv2.circle(pane, cursor, r + 3, ring, 2, cv2.LINE_AA)
                    cv2.circle(pane, cursor, r, selected_color, -1, cv2.LINE_AA)
                elif gesture == "select":
                    r = 20 if hovered_id and not is_white else 11
                    cv2.circle(pane, cursor, r, (192, 38, 211), 2, cv2.LINE_AA)
                    if not is_white and dwell_prog > 0 and hovered_id:
                        cv2.ellipse(pane, cursor, (r + 5, r + 5), -90, 0, int(dwell_prog * 360), (119, 39, 219), 3, cv2.LINE_AA)
                    cv2.circle(pane, cursor, 3, (20, 20, 20) if is_white else (255, 255, 255), -1)
                elif gesture == "erase":
                    er = int(brush_size * 1.9)
                    col = (43, 42, 158) if is_white else (255, 255, 255)
                    cv2.circle(pane, cursor, er, col, 2, cv2.LINE_AA)
                elif gesture == "pause":
                    col = (120, 120, 120) if is_white else (220, 220, 220)
                    cv2.circle(pane, cursor, 8, col, 1, cv2.LINE_AA)

        # Dark pink/black border frame around side-by-side panes
        bordered_left = cv2.copyMakeBorder(canvas_view, 3, 3, 3, 3, cv2.BORDER_CONSTANT, value=(119, 39, 219))
        bordered_right = cv2.copyMakeBorder(cam_view, 3, 3, 3, 3, cv2.BORDER_CONSTANT, value=(153, 23, 157))
        combined = np.hstack((bordered_left, bordered_right))

        # Minimal bottom legend strip
        legend = np.full((34, combined.shape[1], 3), (13, 6, 13), dtype=np.uint8)
        text = "1: Select   |   2: Draw   |   Fist: Erase   |   Palm: Move   |   Keys: Z=Undo  C=Clear  Q=Quit"
        cv2.putText(legend, text, (18, 22), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (230, 200, 220), 1, cv2.LINE_AA)
        final_view = np.vstack((combined, legend))

        cv2.imshow("AirNova - Local Air Canvas", final_view)
        key = cv2.waitKey(1) & 0xFF
        if key == ord("q"):
            break
        elif key == ord("c"):
            save_undo()
            canvas[:] = 255
        elif key == ord("z") and undo_stack:
            canvas[:] = undo_stack.pop()

    cap.release()
    cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
