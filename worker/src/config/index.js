export const config=Object.freeze({
 env:process.env.NODE_ENV||"development",
 redisUrl:process.env.REDIS_URL||"",
 internalApiUrl:(process.env.INTERNAL_API_URL||"http://localhost:5000/internal").replace(/\/$/,""),
 internalApiToken:process.env.INTERNAL_API_TOKEN||"",
 postgresUrl:process.env.DATABASE_URL||"",
 ocr:{python:process.env.OCR_PYTHON||"python",tesseract:process.env.OCR_TESSERACT||"tesseract",pdftoppm:process.env.OCR_PDFTOPPM||"pdftoppm"},
 worker:{concurrency:Number(process.env.WORKER_CONCURRENCY||5),hammingThreshold:Number(process.env.HAMMING_THRESHOLD||5)}
});
