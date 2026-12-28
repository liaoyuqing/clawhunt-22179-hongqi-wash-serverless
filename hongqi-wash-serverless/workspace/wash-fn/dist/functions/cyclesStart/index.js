// Stale compiled output from an earlier pipeline. No function.json was emitted here.
exports.default = async function cyclesStart() {
  return { status: 500, jsonBody: { error: 'STALE_BUILD' } };
};
