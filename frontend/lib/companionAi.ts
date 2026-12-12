export interface CompanionAiConfig {
  /** Toggle the floating AI bubble on/off globally */
  enabled: boolean;
  /** Display name shown on the bubble tooltip and full-screen header */
  name: string;
  /** Short subtitle shown in the full-screen preview */
  tagline: string;
  /** Short badge text shown on the compact floating bubble */
  bubbleLabel: string;
  /**
   * Your friend's AI website URL (e.g. "https://friend-ai.vercel.app").
   * Leave empty ("") while testing to show a "Link coming soon" state.
   */
  websiteUrl: string;
  /**
   * Primary video+audio preview file placed in frontend/public/
   * Supports .mp4 or .webm with audio.
   */
  previewVideoUrl: string;
  /**
   * Optional separate audio track (.mp3 / .wav) if your preview uses an image or silent video.
   * Leave empty ("") when audio is already inside previewVideoUrl.
   */
  previewAudioUrl: string;
  /**
   * Optional portrait/avatar image URL for the floating bubble & video poster
   * (e.g. "/ai-preview/avatar.jpg"). Leave empty ("") to use the built-in minimal portrait icon.
   */
  avatarUrl: string;
}

export const COMPANION_AI_CONFIG: CompanionAiConfig = {
  enabled: true,
  name: "Human AI",
  tagline: "Real-time facial expressions, voice & lifelike presence",
  bubbleLabel: "Live AI",
  websiteUrl: "",
  previewVideoUrl: "/ai-preview/preview.mp4",
  previewAudioUrl: "",
  avatarUrl: "",
};
