function snapshotCommandResponse(value) {
  return JSON.parse(JSON.stringify(value));
}

module.exports = { snapshotCommandResponse };
