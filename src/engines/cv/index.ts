export {
  DETECTOR_VERSION,
  detectBubbles,
  detectPixels,
  toDetectedBubbles,
  type CvBubble,
  type DetectOptions,
} from './bubble-detector';

export {
  PANEL_VERSION,
  assignPanels,
  detectPanelsPixels,
  orderBubbles,
  toDetectedPanels,
  type CvPanel,
  type OrderableBubble,
  type PanelAssignable,
  type PanelBoundary,
  type PanelDiagonal,
} from './reading-order';

export {
  applyStyle,
  candidates,
  profilePixels,
  sample,
  typography,
  type LetteringPart,
  type LetteringProfile,
  type LetteringTypography,
} from './lettering';

export {
  analyze,
  chooseLobes,
  detectClosed,
  expansionOptions,
  hyphenate,
  isJapanese,
  localPixels,
  sample as sampleManga,
  sampleJoined,
  sampleLocal,
  splitLobes,
  splitText,
  type ClosedMangaBubble,
  type ExpansionOption,
  type ExpansionSpan,
  type JoinedSampleResult,
  type LocalCleanResult,
  type MangaAnalysis,
  type MangaLobe,
  type MangaSamplePart,
  type MangaSampleResult,
  type TextSplitOption,
} from './manga-lettering';

export { runAnalyzePage, type AnalyzePageOptions } from './cv.worker';
export { createCvWorkerClient, type CvWorkerClient } from './worker-client';
