/** What the shared parts say where it depends on the program around them. */
export const words = {
  gone: "The app is not answering. Close it and open it again.",
  notAllowed: "The app is not allowed to use the webcam. On Windows, allow it under Settings, Privacy & security, Camera, then try again.",
  missing: (which: string) => `The ${which} tracking file is missing. Install the app again.`,
};
