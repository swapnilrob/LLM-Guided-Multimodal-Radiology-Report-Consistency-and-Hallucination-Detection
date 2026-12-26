const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

/**
 * A stand-in for a Mongoose query: chainable (select, populate, sort, limit,
 * lean) and awaitable, resolving to `result`.
 */
const mockQuery = (result) => {
  const query = {
    select: () => query,
    populate: () => query,
    sort: () => query,
    limit: () => query,
    skip: () => query,
    lean: () => query,
    exec: () => Promise.resolve(result),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
    catch: (reject) => Promise.resolve(result).catch(reject),
  };
  return query;
};

const objectId = () => new mongoose.Types.ObjectId();

/**
 * Makes `protect` accept a request as `user` without a database:
 * returns the Authorization header value.
 */
const signInAs = (user, { Session, User }) => {
  const sessionId = objectId();
  jest.spyOn(Session, 'findOne').mockReturnValue(
    mockQuery({ _id: sessionId, user: user._id, revoked: false, lastActive: new Date() })
  );
  jest.spyOn(Session, 'updateOne').mockReturnValue(mockQuery({}));
  jest.spyOn(User, 'findById').mockReturnValue(mockQuery(user));
  const token = jwt.sign({ id: String(user._id), sid: String(sessionId) }, process.env.JWT_SECRET, {
    expiresIn: '15m',
  });
  return `Bearer ${token}`;
};

const makeUser = (overrides = {}) => ({
  _id: objectId(),
  fullName: 'Test User',
  email: 'test@example.com',
  role: 'clinician',
  accountStatus: 'active',
  storageQuotaUsed: 0,
  storageQuotaLimit: 500,
  retentionDays: null,
  ...overrides,
});

// Smallest valid PNG (1×1 px)
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

module.exports = { mockQuery, objectId, signInAs, makeUser, PNG_1PX };
