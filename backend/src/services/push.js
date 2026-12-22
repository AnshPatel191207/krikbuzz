import webpush from 'web-push';

/**
 * Web Push for wicket alerts (bonus). VAPID keys are generated once and stored
 * in Mongo so subscriptions survive restarts.
 */
export function createPushService({ db, enabled = true }) {
  let publicKey = '';

  async function init() {
    if (!enabled) return;
    try {
      const col = db.collection('config');
      let doc = await col.findOne({ _id: 'vapid' });
      if (!doc) {
        const keys = webpush.generateVAPIDKeys();
        doc = { _id: 'vapid', publicKey: keys.publicKey, privateKey: keys.privateKey, createdAt: new Date() };
        await col.insertOne(doc).catch(async () => {
          // Another instance inserted first; use its keys.
          doc = await col.findOne({ _id: 'vapid' });
        });
      }
      if (doc) {
        publicKey = doc.publicKey;
        webpush.setVapidDetails('mailto:admin@krikbuzz.dev', doc.publicKey, doc.privateKey);
      }
    } catch (err) {
      console.warn('[push] disabled:', err.message);
      publicKey = '';
    }
  }

  function getKey() {
    return publicKey;
  }

  async function subscribe(subscription, userId, matchId = 'demo') {
    if (!publicKey) {
      const err = new Error('Push notifications are not available on this server');
      err.status = 503;
      throw err;
    }
    if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      const err = new Error('Invalid push subscription');
      err.status = 400;
      throw err;
    }
    await db.collection('pushSubs').updateOne(
      { endpoint: subscription.endpoint },
      {
        $set: {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
          matchId,
          userId,
          updatedAt: new Date(),
        },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true }
    );
  }

  async function unsubscribe(endpoint) {
    if (!endpoint) return;
    await db.collection('pushSubs').deleteOne({ endpoint });
  }

  async function notifyWicket(ball) {
    if (!publicKey) return;
    const subs = await db.collection('pushSubs').find({ matchId: ball.matchId }).limit(500).toArray();
    if (!subs.length) return;
    const payload = JSON.stringify({
      title: `WICKET! ${ball.wicket.batter} (${ball.wicket.type})`,
      body: `${ball.bowler} strikes. ${ball.score.battingTeam} ${ball.score.runs}/${ball.score.wickets} in ${ball.score.overs} overs.`,
      url: '/',
      tag: `wicket-${ball.matchId}-${ball.seq}`,
      seq: ball.seq,
    });
    const dead = [];
    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, payload, { TTL: 120, urgency: 'high' });
        } catch (err) {
          if (err?.statusCode === 404 || err?.statusCode === 410) dead.push(sub.endpoint);
        }
      })
    );
    if (dead.length) {
      await db.collection('pushSubs').deleteMany({ endpoint: { $in: dead } });
    }
  }

  return { init, getKey, subscribe, unsubscribe, notifyWicket };
}
