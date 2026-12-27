const HOST = "https://huggingface.co/litert-community";
/** Google's tracking models for the webcam. */
export const TRACKERS = {
  face: {
    file: "face_landmarker.task", url: `${HOST}/MediaPipe-FaceLandmarker/resolve/main/face_landmarker.task`,
    sha256: "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
  },
  body: {
    file: "pose_landmarker.task", url: `${HOST}/MediaPipe-PoseLandmarker-Lite/resolve/main/pose_landmarker_lite.task`,
    sha256: "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
  },
  hand: {
    file: "hand_landmarker.task", url: `${HOST}/MediaPipe-HandLandmarker-Full/resolve/main/hand_landmarker.task`,
    sha256: "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
  },
};
export type Tracker = keyof typeof TRACKERS;
