// Keeps a reference to the Socket.io server so services that are not
// Express handlers (e.g. the pipeline) can push events.
let io = null;

const setIO = (instance) => {
  io = instance;
};

const getIO = () => io;

const userRoom = (userId) => `user:${userId}`;
const analysisRoom = (analysisId) => `analysis:${analysisId}`;

/**
 * Disconnects a user's open sockets — all of them, or only those opened with
 * one session — after sign-out, suspension or session revocation (C6).
 */
const disconnectUserSockets = async (userId, sessionId = null) => {
  if (!io) return;
  try {
    const sockets = await io.in(userRoom(userId)).fetchSockets();
    sockets.forEach((s) => {
      if (!sessionId || s.data.sessionId === String(sessionId)) {
        s.disconnect(true);
      }
    });
  } catch (error) {
    console.error('Failed to disconnect sockets:', error.message);
  }
};

module.exports = { setIO, getIO, userRoom, analysisRoom, disconnectUserSockets };
