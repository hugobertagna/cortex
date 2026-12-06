// Stands in for exceljs in the bundle (scripts/build-editor.js): onlyoffice-web-comp only loads it to turn a
// CSV into a workbook, and Cortex opens .xlsx and .pptx files in this editor, never a CSV.
export default {
  Workbook: class { constructor() { throw new Error('Les fichiers CSV ne s\'ouvrent pas dans cet éditeur'); } },
};
