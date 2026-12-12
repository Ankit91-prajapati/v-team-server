// Shared by every model: the frontend gets `id` (not `_id`) and never sees the password hash.
export const toJSON = {
  virtuals: true,
  versionKey: false,
  transform: (_doc, ret) => {
    delete ret._id;
    delete ret.password;
  },
};
