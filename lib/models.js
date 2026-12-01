// Models and effort levels offered by the assistant's model picker (same idea as the Claude app).
// The server only accepts ids from this list; the page gets it from /api/ai/status.
'use strict';

const MODELS = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', hint: 'Le meilleur équilibre', isDefault: true, fallback: true },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', hint: 'Rapide et moins cher', fallback: true },
  { id: 'claude-fable-5-2', label: 'Fable 5.2', hint: 'Le plus puissant', badge: { account: "Nécessite des crédits d'utilisation", api: 'Le plus cher' }, fallback: true },
  // Claude Haiku 5.5 has no server-side refusal fallback: never send `fallbacks` with it.
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', hint: 'Le plus rapide, pour les questions simples', fallback: false },
];

const EFFORTS = [
  { id: 'low', label: 'Faible' },
  { id: 'medium', label: 'Moyen' },
  { id: 'high', label: 'Élevé' },
  { id: 'xhigh', label: 'Très élevé' },
  { id: 'max', label: 'Max' },
];

const DEFAULT_MODEL = MODELS.find((m) => m.isDefault).id;
const DEFAULT_EFFORT = 'medium';

const getModel = (id) => MODELS.find((m) => m.id === id) || MODELS.find((m) => m.id === DEFAULT_MODEL);
const getEffort = (id) => (EFFORTS.some((e) => e.id === id) ? id : DEFAULT_EFFORT);

module.exports = { MODELS, EFFORTS, DEFAULT_MODEL, DEFAULT_EFFORT, getModel, getEffort };
