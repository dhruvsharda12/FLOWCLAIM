export const config=Object.freeze({
 env:process.env.NODE_ENV||"development",
 redisUrl:process.env.REDIS_URL||"redis://localhost:6379",
 internalApiUrl:(process.env.INTERNAL_API_URL||"http://localhost:5000/internal").replace(/\/$/,""),
 internalApiToken:process.env.INTERNAL_API_TOKEN||"",
 postgresUrl:process.env.DATABASE_URL||"",
 gemini:{apiKey:process.env.GEMINI_API_KEY||"",model:process.env.GEMINI_MODEL||""},
 worker:{concurrency:Number(process.env.WORKER_CONCURRENCY||5),hammingThreshold:Number(process.env.HAMMING_THRESHOLD||5)}
});
