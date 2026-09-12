export default {
  isAvailable: () => false,
  transcribeFile: async () => {
    throw new Error('Video transcription requires iOS 26.');
  },
  cancel: () => {},
};
