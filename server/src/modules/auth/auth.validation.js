const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function validatePasswordStrength(password) {
  const errors = [];

  if (typeof password !== 'string' || password.length === 0) {
    return ['Password is required.'];
  }
  if (password.length < 8) {
    errors.push('Password must be at least 8 characters long.');
  }
  if (password.length > 128) {
    errors.push('Password must not exceed 128 characters.');
  }
  if (!/[a-z]/.test(password)) {
    errors.push('Password must contain at least one lowercase letter.');
  }
  if (!/[A-Z]/.test(password)) {
    errors.push('Password must contain at least one uppercase letter.');
  }
  if (!/\d/.test(password)) {
    errors.push('Password must contain at least one number.');
  }

  return errors;
}

function validateRegisterBody(body) {
  const errors = [];

  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) {
    errors.push('Name is required.');
  } else if (name.length > 100) {
    errors.push('Name must not exceed 100 characters.');
  }

  const email = normalizeEmail(body.email);
  if (!email) {
    errors.push('Email is required.');
  } else if (email.length > 255 || !EMAIL_REGEX.test(email)) {
    errors.push('Please provide a valid email address.');
  }

  const passwordErrors = validatePasswordStrength(body.password);
  errors.push(...passwordErrors);

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: {
      name,
      email,
      password: body.password,
    },
  };
}

function validateLoginBody(body) {
  const errors = [];

  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
  }

  const email = normalizeEmail(body.email);
  if (!email || !EMAIL_REGEX.test(email)) {
    errors.push('Please provide a valid email address.');
  }

  if (typeof body.password !== 'string' || body.password.length === 0) {
    errors.push('Password is required.');
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: {
      email,
      password: body.password,
    },
  };
}

function validateUpdateProfileBody(body) {
  const errors = [];

  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
  }

  const value = {};

  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      errors.push('Name cannot be empty.');
    } else if (name.length > 100) {
      errors.push('Name must not exceed 100 characters.');
    } else {
      value.name = name;
    }
  }

  if (body.avatarUrl !== undefined) {
    if (body.avatarUrl === null || body.avatarUrl === '') {
      value.avatarUrl = null;
    } else if (typeof body.avatarUrl !== 'string') {
      errors.push('avatarUrl must be a valid http or https URL.');
    } else {
      const trimmed = body.avatarUrl.trim();
      if (trimmed.length > 500) {
        errors.push('avatarUrl must not exceed 500 characters.');
      } else {
        try {
          const parsed = new URL(trimmed);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            errors.push('avatarUrl must use http or https protocol.');
          } else {
            value.avatarUrl = trimmed;
          }
        } catch {
          errors.push('avatarUrl must be a valid URL.');
        }
      }
    }
  }

  if (Object.keys(value).length === 0 && errors.length === 0) {
    errors.push('At least one updatable field (name, avatarUrl) is required.');
  }

  if (errors.length > 0) {
    return { errors };
  }

  return { errors: null, value };
}

function validateChangePasswordBody(body) {
  const errors = [];

  if (!body || typeof body !== 'object') {
    return ['Request body is required.'];
  }

  if (
    typeof body.currentPassword !== 'string' ||
    body.currentPassword.length === 0
  ) {
    errors.push('Current password is required.');
  }

  const newPasswordErrors = validatePasswordStrength(body.newPassword);
  errors.push(...newPasswordErrors);

  if (
    body.currentPassword &&
    body.newPassword &&
    body.currentPassword === body.newPassword
  ) {
    errors.push('New password must be different from your current password.');
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    errors: null,
    value: {
      currentPassword: body.currentPassword,
      newPassword: body.newPassword,
    },
  };
}

module.exports = {
  normalizeEmail,
  validateRegisterBody,
  validateLoginBody,
  validateUpdateProfileBody,
  validateChangePasswordBody,
};
