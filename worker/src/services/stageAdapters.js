import { createReceiptExtractor, createBreachSummarizer, GoogleGeminiClient } from '../../../packages/receipt-ai/src/index.js';

export function createReceiptAiAdapter(options = {}) {
  const client = options.client || new GoogleGeminiClient({ apiKey: options.apiKey });
  const config = options.config || {};
  const extractor = createReceiptExtractor({ client, config });
  const summarizer = createBreachSummarizer({ client, config });
  return {
    extract: options.extractMock || (request => extractor.extract(request)),
    summarize: options.summarizeMock || (request => summarizer.summarize(request)),
  };
}
