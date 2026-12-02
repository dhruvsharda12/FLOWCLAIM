import { hammingDistance } from "../similarity/hamming.js";
export function createRedisFingerprintStore(redisClient, {
  keyPrefix = ""
} = {}) {
  const bloom = keyPrefix + "fc:v2:sha-bits",
    sha = keyPrefix + "fc:v2:sha-claims",
    dhash = keyPrefix + "fc:v2:dhash";
  const bits = h => [0, 8, 16].map(i => parseInt(h.slice(i, i + 8), 16) % 1048576);
  return {
    async bloomHasSha256(h) {
      return (await Promise.all(bits(h).map(i => redisClient.getbit(bloom, i)))).every(v => Number(v) === 1);
    },
    async bloomAddSha256(h) {
      await Promise.all(bits(h).map(i => redisClient.setbit(bloom, i, 1)));
    },
    async getClaimIdBySha256(h) {
      return (await redisClient.hget(sha, h)) || null;
    },
    async setClaimIdBySha256(h, id) {
      await redisClient.hsetnx(sha, h, id);
    },
    async addDhash(id, h) {
      await redisClient.hset(dhash, id, h);
    },
    async findDhashCandidates(h, max) {
      const rows = await redisClient.hgetall(dhash);
      return Object.entries(rows).map(([claimId, x]) => ({
        claimId,
        hammingDistance: hammingDistance(h, x)
      })).filter(x => x.hammingDistance <= max).sort((a, b) => a.hammingDistance - b.hammingDistance);
    }
  };
}
