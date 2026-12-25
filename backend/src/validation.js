const EMAIL = /^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+\.[^\s@.<>()",;:\\]{2,}$/;
export const STATUSES = ['new', 'replied', 'closed'];

// Postgres text cannot hold NUL, so strip it instead of failing the insert.
const clean = value => typeof value === 'string' ? value.replaceAll('\0', '').trim() : '';
// Counts characters the way Postgres does (an emoji is one, not two).
const length = value => [...value].length;

export function parseEnquiry(body) {
  const value = {
    name: clean(body?.name).replace(/\s+/g, ' '),
    email: clean(body?.email),
    company: clean(body?.company).replace(/\s+/g, ' ') || null,
    message: clean(body?.message)
  };
  const errors = {};
  if (!value.name) errors.name = 'Enter your name.';
  else if (length(value.name) > 100) errors.name = 'Use 100 characters or fewer.';

  if (!value.email) errors.email = 'Enter your email address.';
  else if (length(value.email) > 254 || !EMAIL.test(value.email)) errors.email = 'Enter a valid email address, like name@example.com.';

  if (value.company && length(value.company) > 150) errors.company = 'Use 150 characters or fewer.';

  if (length(value.message) < 10) errors.message = 'Describe the problem in at least 10 characters.';
  else if (length(value.message) > 5000) errors.message = 'Use 5,000 characters or fewer.';

  return { value, errors: Object.keys(errors).length ? errors : null };
}

export function parseId(raw) {
  const id = /^\d{1,10}$/.test(raw) ? Number(raw) : 0;
  return id >= 1 && id <= 2147483647 ? id : null;
}
