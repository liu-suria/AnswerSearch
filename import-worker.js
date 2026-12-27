"use strict";
importScripts("core.js");

self.onmessage = async ({ data: { file, ext, scripts } }) => {
  try {
    importScripts(...scripts);
    self.postMessage(await AnswerSearch.readFile(file, ext));
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
