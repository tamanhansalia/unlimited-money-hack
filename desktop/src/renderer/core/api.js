// Thin wrapper over window.studio (the preload bridge). Normalises errors; never throws synchronously.

const bridge = window.studio;
export const available = Boolean(bridge);
const DEFAULT_TIMEOUT = 30_000;
const TIMEOUTS = {
  listClis: 20_000,
  testCli: 60_000,
  chat: 105_000,
  inspectSource: 35_000,
  explainerPresets: 15_000,
  explainerDoctor: 50_000,
  explainerPreviewVoice: 95_000,
  explainerFrames: 160_000,
  explainerOpenProject: 15_000,
  explainerLaunchVoiceStudio: 15_000,
  deleteClips: 120_000,
  accounts: 270_000,
  autopilotSyncLearning: 300_000,
  publishingJobs: 90_000,
  addProfile: 270_000,
  addDirectApiProfile: 270_000,
  updateDirectApiProfile: 270_000,
  addDirectBrowserProfile: 270_000,
  updateDirectBrowserProfile: 270_000,
  listBrowsers: 25_000,
  startYoutubeOAuth: 200_000,
  verifyProfile: 270_000,
  updateProfileKeys: 270_000,
  zernioProfiles: 135_000,
  // Allow presigned upload, four destinations and a profile operation ahead of the publish request.
  publishClip: 100 * 60_000,
  retryPublishingJob: 100 * 60_000,
  // Publish-now updates can upload inline to the platform inside the request.
  reschedulePublishingJob: 16 * 60_000,
  cancelPublishingJob: 135_000
};
// The native picker waits for the user. The desktop owns the engine processes and stops the ones that hang.
const UNTIMED = new Set([
  'chooseVideo', 'generate', 'explainerGenerate', 'explainerPreviewRender', 'explainerReviseFilm',
  'explainerResearchTopics', 'explainerDraftScript', 'explainerInstallVoice'
]);
const WRITES = new Set([
  'moveClip', 'deleteClips', 'dismissAutomatedJob', 'addProfile', 'addDirectApiProfile', 'updateDirectApiProfile',
  'addDirectBrowserProfile', 'updateDirectBrowserProfile', 'selectProfile', 'renameProfile',
  'removeProfile', 'verifyProfile', 'updateProfileKeys', 'retryPublishingJob', 'reschedulePublishingJob', 'cancelPublishingJob',
  'autopilotSave', 'autopilotStart', 'autopilotStop', 'autopilotRemove', 'autopilotSyncLearning',
  'autopilotRevertOptimization', 'cancelGeneration'
]);

export function errorMessage(error) {
  return String(error?.message || error || '')
    .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
    .trim() || 'The request failed.';
}

export class TimeoutError extends Error {}

export function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function call(method, ...args) {
  if (typeof bridge?.[method] !== 'function') {
    return Promise.reject(new Error('Open 2PixelHack on your desktop to use this feature.'));
  }
  const request = Promise.resolve().then(() => bridge[method](...args));
  if (UNTIMED.has(method)) return request.catch(normalize);
  const message = method === 'publishClip'
    ? 'Publishing took too long to confirm. Check your publishing destination and refresh the library before trying again.'
    : WRITES.has(method)
      ? 'The desktop did not confirm the change in time. Refresh and check its status before trying again.'
      : 'The desktop did not respond in time. Try again.';
  return withTimeout(request, TIMEOUTS[method] ?? DEFAULT_TIMEOUT, message).catch(normalize);
}

function normalize(error) { throw error instanceof TimeoutError ? error : new Error(errorMessage(error)); }

const subscribe = (method, callback) => (typeof bridge?.[method] === 'function' ? bridge[method](callback) : () => {});

export const api = {
  listClips: () => call('listClips'),
  moveClip: (id, from, to) => call('moveClip', id, from, to),
  deleteClips: (clips, sourceKey) => call('deleteClips', clips, sourceKey),
  openFolder: status => call('openFolder', status),
  revealClip: (id, status) => call('revealClip', id, status),
  openExternal: url => call('openExternal', url),
  openYouTubeStudio: () => call('openYouTubeStudio'),
  chat: (provider, messages) => call('chat', provider, messages),
  resolveSources: ids => call('resolveSources', ids),
  chooseVideo: () => call('chooseVideo'),
  inspectSource: (source, previewAt) => call('inspectSource', source, previewAt),
  listClis: () => call('listClis'),
  testCli: provider => call('testCli', provider),
  generate: (...args) => call('generate', ...args),
  explainerPresets: () => call('explainerPresets'),
  explainerDoctor: () => call('explainerDoctor'),
  explainerResearchTopics: options => call('explainerResearchTopics', options),
  explainerDraftScript: options => call('explainerDraftScript', options),
  explainerGenerate: (jobId, options) => call('explainerGenerate', jobId, options),
  explainerPreviewRender: arg => call('explainerPreviewRender', arg),
  explainerFrames: arg => call('explainerFrames', arg),
  explainerSavePreview: arg => call('explainerSavePreview', arg),
  explainerDiscardPreview: arg => call('explainerDiscardPreview', arg),
  explainerScoreHook: arg => call('explainerScoreHook', arg),
  explainerPreviewVoice: options => call('explainerPreviewVoice', options),
  explainerInstallVoice: () => call('explainerInstallVoice'),
  explainerStop: name => call('explainerStop', name),
  explainerReviseFilm: (jobId, clipId, notes) => call('explainerReviseFilm', jobId, clipId, notes),
  explainerOpenProject: projectDir => call('explainerOpenProject', projectDir),
  explainerLaunchVoiceStudio: () => call('explainerLaunchVoiceStudio'),
  cancelGeneration: id => call('cancelGeneration', id),
  automatedJobs: () => call('automatedJobs'),
  publishingJobs: refresh => call('publishingJobs', refresh),
  dismissAutomatedJob: id => call('dismissAutomatedJob', id),
  accounts: () => call('accounts'),
  addProfile: (name, key, zernioProfileId) => call('addProfile', name, key, zernioProfileId),
  addDirectApiProfile: (name, config) => call('addDirectApiProfile', name, config),
  updateDirectApiProfile: (id, config) => call('updateDirectApiProfile', id, config),
  addDirectBrowserProfile: (name, config) => call('addDirectBrowserProfile', name, config),
  updateDirectBrowserProfile: (id, config) => call('updateDirectBrowserProfile', id, config),
  listBrowsers: () => call('listBrowsers'),
  startYoutubeOAuth: (clientId, clientSecret) => call('startYoutubeOAuth', clientId, clientSecret),
  selectProfile: id => call('selectProfile', id),
  renameProfile: (id, name) => call('renameProfile', id, name),
  removeProfile: id => call('removeProfile', id),
  verifyProfile: id => call('verifyProfile', id),
  updateProfileKeys: (id, key, zernioProfileId) => call('updateProfileKeys', id, key, zernioProfileId),
  zernioProfiles: key => call('zernioProfiles', key),
  publishClip: (id, platforms, details, profileId, connectionId) => call('publishClip', id, platforms, details, profileId, connectionId),
  retryPublishingJob: request => call('retryPublishingJob', request),
  reschedulePublishingJob: request => call('reschedulePublishingJob', request),
  cancelPublishingJob: request => call('cancelPublishingJob', request),
  autopilotList: () => call('autopilotList'),
  autopilotSave: profile => call('autopilotSave', profile),
  autopilotRemove: id => call('autopilotRemove', id),
  autopilotStart: id => call('autopilotStart', id),
  autopilotStop: id => call('autopilotStop', id),
  autopilotSyncLearning: id => call('autopilotSyncLearning', id),
  autopilotRevertOptimization: (id, decisionId) => call('autopilotRevertOptimization', id, decisionId),
  onAutopilot: callback => subscribe('onAutopilot', callback),
  onAutomatedJob: callback => subscribe('onAutomatedJob', callback),
  onPublishingJobsChanged: callback => subscribe('onPublishingJobsChanged', callback),
  onExplainerPreviewStarted: callback => subscribe('onExplainerPreviewStarted', callback),
  onExplainerStatus: callback => subscribe('onExplainerStatus', callback),
  onLog: callback => subscribe('onLog', callback),
  onGenerationStarted: callback => subscribe('onGenerationStarted', callback),
  onLibraryChanged: callback => subscribe('onLibraryChanged', callback)
};
