// These Node test workers compare SQL inventory and plan records with the UTC-only
// pure authorization model. Apply the connection setting before fixture pools open.
process.env.PGOPTIONS=[process.env.PGOPTIONS,'-c timezone=UTC'].filter(Boolean).join(' ');
