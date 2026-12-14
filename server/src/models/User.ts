import { model, Schema } from 'mongoose';

export interface User {
  name: string;
  email: string;
  passwordHash: string;
}

const userSchema = new Schema<User>(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
      unique: true
    },
    passwordHash: { type: String, required: true, select: false }
  },
  { timestamps: true }
);

export const UserModel = model<User>('User', userSchema);