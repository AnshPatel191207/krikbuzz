import { MongoClient, ObjectId } from 'mongodb';

let client = null;
let db = null;

export { ObjectId };

export async function connectDb({ mongoUri, mongoDb }) {
  client = new MongoClient(mongoUri, {
    serverSelectionTimeoutMS: 8000,
    maxPoolSize: 20,
  });
  await client.connect();
  db = client.db(mongoDb);
  await ensureIndexes(db);
  return db;
}

export function getDb() {
  if (!db) throw new Error('Database not connected');
  return db;
}

export async function closeDb() {
  if (client) {
    await client.close();
    client = null;
    db = null;
  }
}

export const collections = () => ({
  users: db.collection('users'),
  matches: db.collection('matches'),
  balls: db.collection('balls'),
  predictions: db.collection('predictions'),
  chat: db.collection('chat'),
  summaries: db.collection('summaries'),
  pushSubs: db.collection('pushSubs'),
  config: db.collection('config'),
});

export async function ensureIndexes(database) {
  await Promise.all([
    database.collection('users').createIndex({ email: 1 }, { unique: true }),
    database.collection('balls').createIndex({ matchId: 1, seq: 1 }, { unique: true }),
    database.collection('balls').createIndex({ matchId: 1, round: 1, seq: 1 }),
    database
      .collection('predictions')
      .createIndex({ matchId: 1, round: 1, userId: 1, innings: 1, over: 1 }, { unique: true }),
    database.collection('predictions').createIndex({ matchId: 1, round: 1, innings: 1, over: 1 }),
    database.collection('chat').createIndex({ matchId: 1, createdAt: 1 }),
    database.collection('chat').createIndex({ matchId: 1, userId: 1, createdAt: -1 }),
    database.collection('summaries').createIndex({ matchId: 1, round: 1, innings: 1 }),
    database.collection('pushSubs').createIndex({ endpoint: 1 }, { unique: true }),
    database.collection('pushSubs').createIndex({ matchId: 1 }),
  ]);
}

export function isValidId(id) {
  return typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id) && ObjectId.isValid(id);
}
