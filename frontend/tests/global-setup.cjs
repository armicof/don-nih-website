// Fixed, non-UTC time zone: date assertions give the same result on every machine and in CI,
// and a bug that mixes up "UTC" and "local time" can't hide (in UTC both are identical).
module.exports = async () => {
  process.env.TZ = 'Asia/Jakarta';
};
