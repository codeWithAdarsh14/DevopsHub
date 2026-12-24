const PROJECT_ROLES = Object.freeze({
  OWNER: 'OWNER',
  ADMIN: 'ADMIN',
  MEMBER: 'MEMBER',
  VIEWER: 'VIEWER',
});

const ROLE_RANK = Object.freeze({
  VIEWER: 1,
  MEMBER: 2,
  ADMIN: 3,
  OWNER: 4,
});

const NON_OWNER_ROLES = Object.freeze([
  PROJECT_ROLES.ADMIN,
  PROJECT_ROLES.MEMBER,
  PROJECT_ROLES.VIEWER,
]);

function hasRequiredProjectRole(actualRole, requiredRole) {
  return (ROLE_RANK[actualRole] || 0) >= (ROLE_RANK[requiredRole] || Infinity);
}

function canAssignRole(actorRole, targetRole) {
  if (actorRole === PROJECT_ROLES.OWNER) {
    return Object.prototype.hasOwnProperty.call(ROLE_RANK, targetRole);
  }
  if (actorRole === PROJECT_ROLES.ADMIN) {
    return NON_OWNER_ROLES.includes(targetRole);
  }
  return false;
}

function canModifyMember(actorRole, existingTargetRole, nextRole = null) {
  if (actorRole === PROJECT_ROLES.OWNER) {
    if (nextRole !== null) {
      return Object.prototype.hasOwnProperty.call(ROLE_RANK, nextRole);
    }
    return true;
  }

  if (actorRole === PROJECT_ROLES.ADMIN) {
    if (existingTargetRole === PROJECT_ROLES.OWNER) {
      return false;
    }
    if (nextRole !== null && !NON_OWNER_ROLES.includes(nextRole)) {
      return false;
    }
    return true;
  }

  return false;
}

module.exports = {
  PROJECT_ROLES,
  ROLE_RANK,
  NON_OWNER_ROLES,
  hasRequiredProjectRole,
  canAssignRole,
  canModifyMember,
};
