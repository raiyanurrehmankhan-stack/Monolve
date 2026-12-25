// One JSON object per line, so Render's log search can filter on fields.
// Never pass request bodies here: they contain visitors' personal details.
const write = (level, message, fields = {}) =>
  (level === 'error' ? console.error : console.log)(
    JSON.stringify({ level, message, time: new Date().toISOString(), ...fields }));

export const logger = {
  info: (message, fields) => write('info', message, fields),
  error: (message, error, fields) =>
    write('error', message, { ...fields, error: error?.message, code: error?.code, stack: error?.stack })
};
