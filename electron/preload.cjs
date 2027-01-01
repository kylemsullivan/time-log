const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('timeLog', {
  chooseNotesDirectory: () => ipcRenderer.invoke('notes:directory'),
  getNotesDirectory: () => ipcRenderer.invoke('notes:get-directory'),
  listNoteDates: (directory) => ipcRenderer.invoke('notes:list-dates', directory),
  readWeekNotes: (range) => ipcRenderer.invoke('notes:read-week', range),
  loadSpans: () => ipcRenderer.invoke('spans:load'),
  saveSpans: (days) => ipcRenderer.invoke('spans:save', days),
  exportFile: (file) => ipcRenderer.invoke('files:export', file),
  importFile: () => ipcRenderer.invoke('files:import'),
  getJiraSettings: () => ipcRenderer.invoke('jira:get-settings'),
  saveJiraSettings: (settings) => ipcRenderer.invoke('jira:save-settings', settings),
  removeJiraToken: () => ipcRenderer.invoke('jira:remove-token'),
  testJira: () => ipcRenderer.invoke('jira:test'),
  checkJira: (week) => ipcRenderer.invoke('jira:check', week),
  addJiraWorklogs: (run) => ipcRenderer.invoke('jira:add', run),
  onJiraProgress: (callback) => {
    const listener = (_event, item) => callback(item);
    ipcRenderer.on('jira:progress', listener);
    return () => ipcRenderer.removeListener('jira:progress', listener);
  },
  onHistoryAction: (callback) => {
    const listener = (_event, action) => callback(action);
    ipcRenderer.on('history:action', listener);
    return () => ipcRenderer.removeListener('history:action', listener);
  },
});
