import { compare, hash } from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { UserModel } from '../models/User.js';
import { AppError } from '../utils/AppError.js';

export interface AuthInput {
  email: string;
  password: string;
}

export interface SafeUser {
  id: string;
  name: string;
  email: string;
}

function toSafeUser(user: { _id: { toString(): string }; name: string; email: string }): SafeUser {
  return { id: user._id.toString(), name: user.name, email: user.email };
}

function isDuplicateEmailError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000
  );
}

export async function registerUser(input: {
  name: string;
  email: string;
  password: string;
}): Promise<SafeUser> {
  const passwordHash = await hash(input.password, 12);

  try {
    const user = await UserModel.create({
      name: input.name,
      email: input.email,
      passwordHash
    });
    return toSafeUser(user);
  } catch (error) {
    if (isDuplicateEmailError(error)) {
      throw new AppError(409, 'email_already_registered', 'An account with this email already exists.');
    }
    throw error;
  }
}

export async function loginUser(
  input: AuthInput
): Promise<{ user: SafeUser; accessToken: string; tokenType: 'Bearer'; expiresIn: number }> {
  const user = await UserModel.findOne({ email: input.email }).select('+passwordHash');
  if (!user || !(await compare(input.password, user.passwordHash))) {
    throw new AppError(401, 'invalid_credentials', 'Email or password is incorrect.');
  }

  return {
    user: toSafeUser(user),
    accessToken: jwt.sign({ sub: user._id.toString() }, env.JWT_SECRET, {
      algorithm: 'HS256',
      expiresIn: env.JWT_ACCESS_TOKEN_TTL_SECONDS
    }),
    tokenType: 'Bearer',
    expiresIn: env.JWT_ACCESS_TOKEN_TTL_SECONDS
  };
}

export async function getCurrentUser(userId: string): Promise<SafeUser> {
  const user = await UserModel.findById(userId);
  if (!user) {
    throw new AppError(404, 'user_not_found', 'The authenticated user no longer exists.');
  }
  return toSafeUser(user);
}
