import { Config } from "@remotion/cli/config";

// The live sky is WebGL: ANGLE draws it on the GPU in the headless browser.
Config.setChromiumOpenGlRenderer("angle");
Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(92);
Config.setOverwriteOutput(true);
// This machine crashes under all-core load (ARC-115): never more than three browser tabs.
Config.setConcurrency(3);
