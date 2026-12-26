// File: backend/models/Admin.js
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const adminRoles = ["super_admin", "platform_admin", "support_admin"];
const adminStatuses = ["active", "inactive"];

const AdminSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: [true, "Full name is required"],
      trim: true,
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: 6,
    },
    role: {
      type: String,
      enum: adminRoles,
      default: "support_admin",
    },
    status: {
      type: String,
      enum: adminStatuses,
      default: "active",
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
    },
  },
  {
    timestamps: true,
  }
);

// Hash password before saving (async hooks take no `next` in Mongoose 9)
AdminSchema.pre("save", async function () {
  if (!this.isModified("password")) return;
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

// Compare entered password with hashed password
AdminSchema.methods.comparePassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

module.exports = mongoose.model("Admin", AdminSchema);

// ═══ END OF FILE: backend/models/Admin.js ═══