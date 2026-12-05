"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { updateStudentAvatar, fetchPresetAvatars, PresetAvatar } from "../lib/api";
import { IconClose, IconCheck, IconRotateCcw, IconPencil, IconEraser, IconGrid } from "./Icons";
import { sfx } from "../lib/sfx";

interface PixelAvatarModalProps {
  isOpen: boolean;
  onClose: () => void;
  usn: string;
  name: string;
  percentage?: number;
  totalBacklogs?: number;
  initialPixelArt?: string;
  onAvatarSaved: (newPixelArt: string) => void;
  isObsidian?: boolean;
}

// Built-in 10x10 pixel art presets
export const PIXEL_PRESETS: { name: string; icon: string; pattern: string }[] = [
  {
    name: "Smiley",
    icon: "😊",
    pattern:
      "0011111100" +
      "0100000010" +
      "1010000101" +
      "1010000101" +
      "1000000001" +
      "1010000101" +
      "1001111001" +
      "1000000001" +
      "0100000010" +
      "0011111100",
  },
  {
    name: "Wink",
    icon: "😉",
    pattern:
      "0011111100" +
      "0100000010" +
      "1010000001" +
      "1010001111" +
      "1000000001" +
      "1010000101" +
      "1001111001" +
      "1000000001" +
      "0100000010" +
      "0011111100",
  },
  {
    name: "Upside Down",
    icon: "🙃",
    pattern:
      "0011111100" +
      "0100000010" +
      "1000000001" +
      "1001111001" +
      "1010000101" +
      "1000000001" +
      "1010000101" +
      "1010000101" +
      "0100000010" +
      "0011111100",
  },
  {
    name: "Straight",
    icon: "😑",
    pattern:
      "0011111100" +
      "0100000010" +
      "1000000001" +
      "1011001101" +
      "1000000001" +
      "1000000001" +
      "1011111101" +
      "1000000001" +
      "0100000010" +
      "0011111100",
  },
  {
    name: "Sad Face",
    icon: "🥺",
    pattern:
      "0011111100" +
      "0100000010" +
      "1010000101" +
      "1010000101" +
      "1000000001" +
      "1001111001" +
      "1010000101" +
      "1000000001" +
      "0100000010" +
      "0011111100",
  },
  {
    name: "Peace",
    icon: "✌️",
    pattern:
      "0011011000" +
      "0011011000" +
      "0011011000" +
      "0011111000" +
      "0111111100" +
      "0110001100" +
      "0111111100" +
      "0011111000" +
      "0011111000" +
      "0001110000",
  },
  {
    name: "Eyes",
    icon: "👀",
    pattern:
      "0000000000" +
      "0111001110" +
      "1111011110" +
      "1101011010" +
      "1101011010" +
      "1111011110" +
      "0111001110" +
      "0000000000" +
      "0000000000" +
      "0000000000",
  },
  {
    name: "Heart",
    icon: "❤️",
    pattern:
      "0000000000" +
      "0110000110" +
      "1111001111" +
      "1111111111" +
      "1111111111" +
      "0111111110" +
      "0011111100" +
      "0001111000" +
      "0000110000" +
      "0000000000",
  },
  {
    name: "Cross",
    icon: "❌",
    pattern:
      "1100000011" +
      "1110000111" +
      "0111001110" +
      "0011111100" +
      "0001111000" +
      "0001111000" +
      "0011111100" +
      "0111001110" +
      "1110000111" +
      "1100000011",
  },
  {
    name: "Star",
    icon: "⭐️",
    pattern:
      "0000110000" +
      "0000110000" +
      "0111111110" +
      "0011111100" +
      "0001111000" +
      "0011111100" +
      "0110110110" +
      "1100000011" +
      "1000000001" +
      "0000000000",
  },
  {
    name: "Ghost",
    icon: "👻",
    pattern:
      "0001111000" +
      "0011111100" +
      "0111111110" +
      "0101101110" +
      "0101101110" +
      "0111111110" +
      "0111111110" +
      "0111111110" +
      "0101101101" +
      "0100100101",
  },
  {
    name: "Robot",
    icon: "🤖",
    pattern:
      "0000110000" +
      "0000110000" +
      "0111111110" +
      "1101111011" +
      "1101111011" +
      "0111111110" +
      "0101010110" +
      "0111111110" +
      "0010000100" +
      "0011111100",
  },
  {
    name: "Invader",
    icon: "👾",
    pattern:
      "0001111000" +
      "0011111100" +
      "0111111110" +
      "1101111011" +
      "1111111111" +
      "0010110100" +
      "0101001010" +
      "1010000101" +
      "0000000000" +
      "0000000000",
  },
];

export function getGradeColorInfo(percentage?: number, totalBacklogs?: number) {
  if (percentage !== undefined && percentage >= 80 && (totalBacklogs ?? 0) === 0) {
    return {
      name: "Distinction Scholar",
      color: "#f59e0b", // Gold Amber
      bg: "rgba(245, 158, 11, 0.15)",
      badge: "Gold Amber",
    };
  }
  if (totalBacklogs !== undefined && totalBacklogs > 0) {
    return {
      name: "Backlogs Challenge",
      color: totalBacklogs >= 3 ? "#ef4444" : "#f97316", // Crimson or Flame
      bg: totalBacklogs >= 3 ? "rgba(239, 68, 68, 0.15)" : "rgba(249, 115, 22, 0.15)",
      badge: totalBacklogs >= 3 ? "Crimson Red" : "Flame Orange",
    };
  }
  if (percentage !== undefined && percentage >= 75) {
    return {
      name: "First Class Distinction",
      color: "#10b981", // Emerald
      bg: "rgba(16, 185, 129, 0.15)",
      badge: "Emerald Green",
    };
  }
  if (percentage !== undefined && percentage >= 60) {
    return {
      name: "First Class",
      color: "#2563eb", // Royal Cobalt Blue
      bg: "rgba(37, 99, 235, 0.15)",
      badge: "Royal Blue",
    };
  }
  return {
    name: "Second Class",
    color: "#06b6d4", // Cyan
    bg: "rgba(6, 182, 212, 0.15)",
    badge: "Cyber Cyan",
  };
}

export default function PixelAvatarModal({
  isOpen,
  onClose,
  usn,
  name,
  percentage,
  totalBacklogs,
  initialPixelArt,
  onAvatarSaved,
  isObsidian = true,
}: PixelAvatarModalProps) {
  const gradeInfo = getGradeColorInfo(percentage, totalBacklogs);
  const [avatarTab, setAvatarTab] = useState<"gallery" | "pixel">("gallery");
  const [presets, setPresets] = useState<PresetAvatar[]>([]);
  const [presetCategories, setPresetCategories] = useState<string[]>([]);
  const [activeCategory, setActiveCategory] = useState<string>("All");
  const [presetsLoading, setPresetsLoading] = useState<boolean>(false);
  const [selectedImage, setSelectedImage] = useState<string>("");
  const [pixels, setPixels] = useState<boolean[]>(Array(100).fill(false));
  const [activeTool, setActiveTool] = useState<"pencil" | "eraser">("pencil");
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  // Refs for instantaneous synchronous event handling
  const pixelsRef = useRef<boolean[]>(pixels);
  pixelsRef.current = pixels;

  const isPaintingRef = useRef(false);
  const drawTargetValueRef = useRef<boolean>(true);
  const activeToolRef = useRef<"pencil" | "eraser">(activeTool);
  activeToolRef.current = activeTool;

  // Global mouseup / touchend listener to guarantee painting stops
  useEffect(() => {
    const handleGlobalRelease = () => {
      isPaintingRef.current = false;
    };
    window.addEventListener("mouseup", handleGlobalRelease);
    window.addEventListener("touchend", handleGlobalRelease);
    window.addEventListener("touchcancel", handleGlobalRelease);
    return () => {
      window.removeEventListener("mouseup", handleGlobalRelease);
      window.removeEventListener("touchend", handleGlobalRelease);
      window.removeEventListener("touchcancel", handleGlobalRelease);
    };
  }, []);

  // Initialize avatar state & load admin preset gallery when modal opens
  useEffect(() => {
    if (isOpen) {
      setSuccessMsg("");
      setErrorMsg("");
      let pattern = initialPixelArt || "";
      if (!pattern && typeof window !== "undefined") {
        pattern = localStorage.getItem(`vtu_avatar_${usn.toUpperCase()}`) || "";
      }
      const isImg =
        pattern.startsWith("data:image/") ||
        pattern.startsWith("http://") ||
        pattern.startsWith("https://");

      if (isImg) {
        setSelectedImage(pattern);
        setAvatarTab("gallery");
        setPixels(PIXEL_PRESETS[0].pattern.split("").map((ch) => ch === "1"));
      } else if (pattern && pattern.length === 100) {
        setSelectedImage("");
        setPixels(pattern.split("").map((ch) => ch === "1"));
      } else {
        setSelectedImage("");
        setPixels(PIXEL_PRESETS[0].pattern.split("").map((ch) => ch === "1"));
      }

      setPresetsLoading(true);
      fetchPresetAvatars()
        .then((res) => {
          setPresets(res.items || []);
          setPresetCategories(res.categories || []);
          if (!isImg && (!res.items || res.items.length === 0)) {
            setAvatarTab("pixel");
          }
        })
        .catch(() => {
          setPresets([]);
        })
        .finally(() => setPresetsLoading(false));
    }
  }, [isOpen, initialPixelArt, usn]);

  const updateSinglePixel = useCallback((index: number, val: boolean) => {
    setPixels((prev) => {
      if (prev[index] === val) return prev;
      const next = [...prev];
      next[index] = val;
      return next;
    });
  }, []);

  // Pointer/Mouse Down on a cell
  const handleCellPointerDown = (index: number, e: React.MouseEvent | React.TouchEvent) => {
    // Prevent default touch scrolling/gestures on the canvas
    if (e.cancelable) e.preventDefault();
    isPaintingRef.current = true;

    let targetVal: boolean;
    if (activeToolRef.current === "eraser") {
      targetVal = false;
    } else {
      // Toggle current cell state when clicking with pencil
      targetVal = !pixelsRef.current[index];
    }

    drawTargetValueRef.current = targetVal;
    updateSinglePixel(index, targetVal);
    sfx.playMechanicalClick();
  };

  // Mouse drag enter on a cell (desktop)
  const handleCellMouseEnter = (index: number) => {
    if (isPaintingRef.current) {
      updateSinglePixel(index, drawTargetValueRef.current);
    }
  };

  // Touch drag move over grid (mobile)
  const handleTouchMove = (e: React.TouchEvent) => {
    if (!isPaintingRef.current) return;
    if (e.touches.length > 0) {
      const touch = e.touches[0];
      const elem = document.elementFromPoint(touch.clientX, touch.clientY);
      const idxAttr = elem?.getAttribute("data-pixel-idx");
      if (idxAttr !== null && idxAttr !== undefined) {
        const idx = parseInt(idxAttr, 10);
        if (!isNaN(idx) && idx >= 0 && idx < 100) {
          updateSinglePixel(idx, drawTargetValueRef.current);
        }
      }
    }
  };

  const handleApplyPreset = (pattern: string) => {
    sfx.playSonar();
    if (pattern.length === 100) {
      setPixels(pattern.split("").map((ch) => ch === "1"));
    }
  };

  const handleClear = () => {
    sfx.playMechanicalClick();
    setPixels(Array(100).fill(false));
  };

  const handleInvert = () => {
    sfx.playMechanicalClick();
    setPixels((prev) => prev.map((val) => !val));
  };

  const handleSave = async () => {
    if (avatarTab === "gallery" && !selectedImage) {
      setErrorMsg("Please select a photo from the gallery, or switch to Pixel Studio.");
      return;
    }

    sfx.playMechanicalClick();
    setSaving(true);
    setErrorMsg("");
    setSuccessMsg("");

    const payloadString =
      avatarTab === "gallery" ? selectedImage : pixels.map((b) => (b ? "1" : "0")).join("");

    try {
      // 1. Save locally for 0ms offline instant display
      if (typeof window !== "undefined") {
        localStorage.setItem(`vtu_avatar_${usn.toUpperCase()}`, payloadString);
        window.dispatchEvent(
          new CustomEvent("vtu:avatar-updated", {
            detail: { usn: usn.toUpperCase(), pixelArt: payloadString },
          })
        );
      }

      // 2. Persist to backend database for synchronization across devices & leaderboards
      await updateStudentAvatar(usn, payloadString);
      setSuccessMsg("🎉 Avatar saved to your verified student profile!");
      sfx.playSonarChime();
      onAvatarSaved(payloadString);
      setTimeout(() => {
        onClose();
      }, 900);
    } catch (err: any) {
      console.warn("Avatar save warning:", err);
      // Even if network fails, local storage holds the change
      setSuccessMsg("Saved locally on your device!");
      onAvatarSaved(payloadString);
      setTimeout(() => {
        onClose();
      }, 900);
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  const filteredPresets =
    activeCategory === "All"
      ? presets
      : presets.filter((p) => p.category.toLowerCase() === activeCategory.toLowerCase());

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm overflow-y-auto"
      onMouseUp={() => {
        isPaintingRef.current = false;
      }}
    >
      <div
        className={`relative max-w-lg w-full rounded-2xl sm:rounded-3xl border shadow-2xl p-4 sm:p-6 space-y-4 my-auto transition-all ${isObsidian
          ? "bg-[#0c0e12] border-slate-800 text-white"
          : "bg-white border-slate-200 text-slate-900"
          }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-inherit">
          <div>
            <h2 className="font-bold text-base sm:text-lg tracking-tight leading-none">
              Avatar
            </h2>
            <p className="text-[11px] opacity-60 font-mono mt-1">
              {usn} • {name}
            </p>
          </div>
          <button
            onClick={onClose}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${isObsidian ? "text-slate-400 hover:text-white" : "text-slate-500 hover:text-slate-900"
              }`}
          >
            <IconClose className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher: Photo Gallery vs Pixel Studio */}
        <div
          className={`grid grid-cols-2 gap-1.5 p-1 rounded-xl border ${isObsidian ? "bg-slate-950 border-slate-800" : "bg-slate-100 border-slate-200"
            }`}
        >
          <button
            type="button"
            onClick={() => {
              sfx.playMechanicalClick();
              setAvatarTab("gallery");
              setErrorMsg("");
            }}
            className={`py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${avatarTab === "gallery"
              ? isObsidian
                ? "bg-cyan-500 text-slate-950 shadow-xs"
                : "bg-white text-slate-900 shadow-xs"
              : isObsidian
                ? "text-slate-400 hover:text-white"
                : "text-slate-600 hover:text-slate-900"
              }`}
          >
            <IconGrid className="w-3.5 h-3.5" />
            <span>Photo Gallery</span>
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.playMechanicalClick();
              setAvatarTab("pixel");
              setErrorMsg("");
            }}
            className={`py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${avatarTab === "pixel"
              ? isObsidian
                ? "bg-cyan-500 text-slate-950 shadow-xs"
                : "bg-white text-slate-900 shadow-xs"
              : isObsidian
                ? "text-slate-400 hover:text-white"
                : "text-slate-600 hover:text-slate-900"
              }`}
          >
            <IconPencil className="w-3.5 h-3.5" />
            <span>Pixel Studio</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-1">
          <span className="text-[11px] opacity-60">
            Pick a photo or draw your own pixel avatar
          </span>
          <span
            className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full border shrink-0 ${isObsidian
              ? "bg-purple-500/10 text-purple-300 border-purple-500/30"
              : "bg-purple-50 text-purple-700 border-purple-200"
              }`}
          >
            ✨ GIF Avatars Coming Soon
          </span>
        </div>

        {avatarTab === "gallery" ? (
          <div className="space-y-3">
            {/* Category Filter Chips */}
            {presetCategories.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {["All", ...presetCategories].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      sfx.playMechanicalClick();
                      setActiveCategory(cat);
                    }}
                    className={`px-3 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 border transition-all cursor-pointer ${activeCategory === cat
                      ? isObsidian
                        ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/40"
                        : "bg-slate-900 text-white border-slate-900"
                      : isObsidian
                        ? "bg-slate-950 text-slate-400 border-slate-800 hover:text-white"
                        : "bg-slate-100 text-slate-600 border-slate-200 hover:text-slate-900"
                      }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            {/* Gallery Grid */}
            {presetsLoading ? (
              <div className="py-10 text-center text-xs opacity-60">Loading avatar collection...</div>
            ) : filteredPresets.length === 0 ? (
              <div
                className={`py-10 px-4 text-center rounded-2xl border border-dashed text-xs ${isObsidian
                  ? "border-slate-800 bg-slate-950/50 text-slate-400"
                  : "border-slate-200 bg-slate-50 text-slate-500"
                  }`}
              >
                No photos uploaded in this category yet. Check back soon or create one in Pixel Studio!
              </div>
            ) : (
              <div className="grid grid-cols-4 sm:grid-cols-5 gap-2.5 max-h-[280px] overflow-y-auto pr-1">
                {filteredPresets.map((item) => {
                  const isSelected = selectedImage === item.image_data;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        sfx.playMechanicalClick();
                        setSelectedImage(item.image_data);
                        setErrorMsg("");
                      }}
                      title={item.label || item.category}
                      className={`group relative aspect-square rounded-2xl overflow-hidden border-2 transition-all cursor-pointer active:scale-95 ${isSelected
                        ? isObsidian
                          ? "border-cyan-400 ring-2 ring-cyan-400/40 scale-[1.03]"
                          : "border-blue-600 ring-2 ring-blue-500/30 scale-[1.03]"
                        : isObsidian
                          ? "border-slate-800 hover:border-slate-600"
                          : "border-slate-200 hover:border-slate-400"
                        }`}
                    >
                      <img
                        src={item.image_data}
                        alt={item.label || item.category}
                        className="w-full h-full object-cover"
                      />
                      {isSelected && (
                        <div className="absolute top-1 right-1 w-5 h-5 rounded-full bg-cyan-500 text-slate-950 flex items-center justify-center shadow-md">
                          <IconCheck className="w-3 h-3 stroke-[3]" />
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Main Canvas + Live Previews */}
            <div className="flex flex-col sm:flex-row items-center justify-center gap-4 py-1">
              {/* 10x10 Interactive Grid */}
              <div
                className="p-2.5 rounded-2xl border bg-black/40 border-inherit select-none touch-none"
                onTouchMove={handleTouchMove}
              >
                <div
                  className="grid grid-cols-10 gap-1 select-none"
                  style={{ width: "240px", height: "240px" }}
                >
                  {pixels.map((isFilled, idx) => (
                    <div
                      key={idx}
                      data-pixel-idx={idx}
                      role="button"
                      tabIndex={0}
                      onMouseDown={(e) => handleCellPointerDown(idx, e)}
                      onMouseEnter={() => handleCellMouseEnter(idx)}
                      onTouchStart={(e) => handleCellPointerDown(idx, e)}
                      className="rounded-xs cursor-pointer select-none transition-colors duration-75 focus:outline-none"
                      style={{
                        backgroundColor: isFilled ? gradeInfo.color : "rgba(255, 255, 255, 0.05)",
                        border: isFilled
                          ? `1px solid ${gradeInfo.color}`
                          : "1px solid rgba(255, 255, 255, 0.08)",
                      }}
                      title={`Pixel ${idx + 1}`}
                    />
                  ))}
                </div>
              </div>

              {/* Real-time Previews */}
              <div className="flex sm:flex-col items-center justify-center gap-3">
                <div className="text-center space-y-1">
                  <span className="text-[10px] uppercase font-bold opacity-50 block">Preview</span>
                  <div
                    className="w-14 h-14 rounded-xl border flex items-center justify-center overflow-hidden mx-auto shadow-sm"
                    style={{
                      backgroundColor: gradeInfo.bg,
                      borderColor: `${gradeInfo.color}50`,
                    }}
                  >
                    <div className="grid grid-cols-10 gap-[1.5px] w-12 h-12">
                      {pixels.map((isFilled, idx) => (
                        <div
                          key={idx}
                          className="rounded-[0.5px]"
                          style={{
                            backgroundColor: isFilled ? gradeInfo.color : "transparent",
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  <span className="text-[9px] font-mono opacity-50">Profile (48px)</span>
                </div>

                <div className="text-center space-y-1">
                  <div
                    className="w-9 h-9 rounded-lg border flex items-center justify-center overflow-hidden mx-auto shadow-xs"
                    style={{
                      backgroundColor: gradeInfo.bg,
                      borderColor: `${gradeInfo.color}50`,
                    }}
                  >
                    <div className="grid grid-cols-10 gap-[1px] w-7 h-7">
                      {pixels.map((isFilled, idx) => (
                        <div
                          key={idx}
                          className="rounded-[0.2px]"
                          style={{
                            backgroundColor: isFilled ? gradeInfo.color : "transparent",
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  <span className="text-[9px] font-mono opacity-50">Table (32px)</span>
                </div>
              </div>
            </div>

            {/* Canvas Tools: Pencil / Eraser / Invert / Clear */}
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-inherit flex-wrap">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] opacity-60 font-medium mr-1">Tool:</span>
                <button
                  type="button"
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setActiveTool("pencil");
                  }}
                  className={`px-2.5 py-1 text-xs rounded-lg border font-semibold flex items-center gap-1.5 transition-all ${activeTool === "pencil"
                    ? "border-amber-500 bg-amber-500/20 text-amber-300 shadow-xs"
                    : "border-inherit opacity-70 hover:opacity-100 hover:bg-white/5"
                    }`}
                >
                  <IconPencil className="w-3.5 h-3.5" />
                  <span>Draw</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sfx.playMechanicalClick();
                    setActiveTool("eraser");
                  }}
                  className={`px-2.5 py-1 text-xs rounded-lg border font-semibold flex items-center gap-1.5 transition-all ${activeTool === "eraser"
                    ? "border-rose-500 bg-rose-500/20 text-rose-300 shadow-xs"
                    : "border-inherit opacity-70 hover:opacity-100 hover:bg-white/5"
                    }`}
                >
                  <IconEraser className="w-3.5 h-3.5" />
                  <span>Eraser</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleInvert}
                  className="px-2.5 py-1 text-xs rounded-lg border border-inherit hover:bg-white/5 transition-colors font-medium flex items-center gap-1"
                  title="Invert all pixels"
                >
                  <IconRotateCcw className="w-3 h-3" />
                  <span>Invert</span>
                </button>
                <button
                  type="button"
                  onClick={handleClear}
                  className="px-2.5 py-1 text-xs rounded-lg border border-inherit text-rose-400 hover:bg-rose-500/10 transition-colors font-medium"
                  title="Clear all pixels to transparent"
                >
                  Clear
                </button>
              </div>
            </div>

            {/* Built-in Presets */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold uppercase tracking-wider opacity-60">
                  Pick a Preset (1-Tap):
                </label>
                <span className="text-[10px] opacity-50">Click to load &amp; tweak</span>
              </div>
              <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                {PIXEL_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => handleApplyPreset(p.pattern)}
                    className="py-1.5 px-1 rounded-xl border border-inherit bg-white/[0.02] hover:bg-white/[0.08] active:scale-95 transition-all flex flex-col items-center justify-center gap-0.5 text-center group cursor-pointer"
                    title={`Load ${p.name} preset`}
                  >
                    <span className="text-lg group-hover:scale-110 transition-transform">{p.icon}</span>
                    <span className="text-[9px] font-semibold truncate w-full">{p.name}</span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {successMsg && (
          <p className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 p-2 rounded-xl text-center font-medium animate-in fade-in">
            {successMsg}
          </p>
        )}
        {errorMsg && (
          <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 p-2 rounded-xl text-center font-medium animate-in fade-in">
            {errorMsg}
          </p>
        )}

        {/* Action Buttons */}
        <div className="pt-2 flex items-center justify-end gap-2 border-t border-inherit">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold rounded-xl text-slate-400 hover:text-white transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100 shadow-sm active:scale-[0.98] transition-all disabled:opacity-50 flex items-center gap-1.5 cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 dark:focus-visible:ring-cyan-400"
          >
            <IconCheck className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>{saving ? "Saving Avatar..." : "Save Avatar"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
