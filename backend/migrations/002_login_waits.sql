-- Wrong sign-in tries, counted per visitor address. blocked_until = 'infinity' means locked.
CREATE TABLE login_attempts (
  address       text PRIMARY KEY,
  failures      integer NOT NULL,
  last_attempt  timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz
);
