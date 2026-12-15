// The scanner's configuration with eslint-plugin-obsidianmd 0.5.0: the directory reported for 1.1.0 what its stricter
// rules report and the newest allow - a style reset to nothing, a <link> in a shadow root (eslint.config.mjs).
import strict from "eslint-plugin-obsidianmd-strict";
import { scannerConfig } from "./eslint.config.mjs";

export default scannerConfig(strict);
