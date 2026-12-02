const messages = require('./messages.json');
function resolveLanguage(preference, system) {
  const language = preference && preference !== 'system' ? preference : system;
  if (/^zh/i.test(language)) return 'zh-CN';
  if (/^th/i.test(language)) return 'th';
  return 'en';
}
function translate(text, language) {
  const error = typeof text === 'string' && text.match(/^API 返回错误（(\d+)），请检查配置。$/);
  if (error) return translate('API 返回错误（{code}），请检查配置。', language).replace('{code}', error[1]);
  if (language === 'zh-CN') return text;
  return messages[text]?.[language === 'th' ? 1 : 0] ?? text;
}
module.exports = { resolveLanguage, translate };
