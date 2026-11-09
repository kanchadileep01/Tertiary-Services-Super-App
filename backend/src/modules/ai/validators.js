const { z } = require('zod');

const searchQuerySchema = z.object({
  query: z.string().trim().min(1, 'Search query cannot be empty').max(255),
  module: z.enum(['hospitality', 'entertainment', 'retail', 'finance', 'all']).optional().default('all'),
  limit: z.coerce.number().int().positive().max(50).optional().default(10),
});

const searchSuggestSchema = z.object({
  q: z.string().trim().min(1).max(100),
});

const chatMessageSchema = z.object({
  sessionId: z.coerce.number().int().positive().optional(),
  message: z.string().trim().min(1, 'Message cannot be empty').max(2000),
  moduleContext: z.enum(['general', 'hospitality', 'entertainment', 'retail', 'finance']).optional().default('general'),
  actionToken: z.string().trim().optional(),
  confirmed: z.boolean().optional(),
});

const createSessionSchema = z.object({
  title: z.string().trim().max(150).optional(),
  moduleContext: z.enum(['general', 'hospitality', 'entertainment', 'retail', 'finance']).optional().default('general'),
});

const recommendationsQuerySchema = z.object({
  module: z.enum(['hospitality', 'entertainment', 'retail', 'all']).optional().default('all'),
  limit: z.coerce.number().int().positive().max(20).optional().default(6),
});

const insightsQuerySchema = z.object({
  period: z.enum(['month', 'year', 'all']).optional().default('month'),
});

module.exports = {
  searchQuerySchema,
  searchSuggestSchema,
  chatMessageSchema,
  createSessionSchema,
  recommendationsQuerySchema,
  insightsQuerySchema,
};

