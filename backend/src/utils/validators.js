const { z } = require('zod');

// FR-AUTH-01 / 8.1: normalised email; password length + complexity guidance.
const email = z
  .string({ required_error: 'Email is required.' })
  .trim()
  .toLowerCase()
  .max(255)
  .email('Enter a valid email address.');

const password = z
  .string({ required_error: 'Password is required.' })
  .min(10, 'Use at least 10 characters.')
  .max(128, 'Use 128 characters or fewer.')
  .refine((p) => /[a-z]/.test(p), 'Include a lowercase letter.')
  .refine((p) => /[A-Z]/.test(p), 'Include an uppercase letter.')
  .refine((p) => /\d/.test(p), 'Include a number.');

const name = z.string({ required_error: 'Name is required.' }).trim().min(2, 'Enter your name.').max(120);

const phone = z
  .string()
  .trim()
  .regex(/^[+\d][\d\s-]{5,28}$/, 'Enter a valid phone number.')
  .nullable()
  .optional();

const registerSchema = z.object({ name, email, password, phone }).strict();
const loginSchema = z.object({ email, password: z.string().min(1).max(128) }).strict();
const forgotSchema = z.object({ email }).strict();
const resetSchema = z.object({ token: z.string().length(64), password }).strict();
const profileUpdateSchema = z
  .object({ name: name.optional(), phone })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');
const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: password }).strict();

module.exports = {
  email,
  password,
  registerSchema,
  loginSchema,
  forgotSchema,
  resetSchema,
  profileUpdateSchema,
  changePasswordSchema,
};
