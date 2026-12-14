// Award Cycles moved out of System Settings > General into its own module (2026-12-14). Roles
// and people who could manage cycles through 'settings' get the new 'award_cycles' permission,
// and so does the Secretariat role. Used by setup-db and export-deploy-sql, run once.
const awardCyclesModuleStatements = [
  `INSERT IGNORE INTO praise_role_permissions (role_id, permission_key)
   SELECT role_id, 'award_cycles' FROM praise_role_permissions WHERE permission_key = 'settings'`,
  `INSERT IGNORE INTO praise_role_permissions (role_id, permission_key)
   SELECT id, 'award_cycles' FROM praise_access_roles WHERE code = 'secretariat'`,
  `INSERT IGNORE INTO praise_user_permission_overrides (employee_id, permission_key, is_allowed)
   SELECT employee_id, 'award_cycles', is_allowed FROM praise_user_permission_overrides WHERE permission_key = 'settings'`,
]

module.exports = { awardCyclesModuleStatements }
