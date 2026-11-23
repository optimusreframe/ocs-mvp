export function portalRequestRefreshState(state, { preserveMessage = false } = {}) {
  return {
    ...state,
    loading: true,
    error: '',
    message: preserveMessage ? state.message : '',
  };
}

export function canSchedulePortalAppointment(item, { calendarWrite = false } = {}) {
  return calendarWrite === true
    && item?.category === 'appointment'
    && item?.status === 'in_review';
}
