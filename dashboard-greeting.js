(function exposeDashboardGreeting(root, createGreeting) {
  const greeting = createGreeting();
  if (typeof module === 'object' && module.exports) module.exports = greeting;
  else root.sunwiseDashboardGreeting = greeting;
})(globalThis, function createGreeting() {
  return function dashboardGreeting(installerName, date = new Date()) {
    const hour = date.getHours();
    const period = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
    const firstName = String(installerName || '').trim().split(/\s+/)[0];
    return {
      greeting: `Good ${period}${firstName ? `, ${firstName}` : ''} ☀️`,
      date: new Intl.DateTimeFormat('en-NG', {
        weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
      }).format(date)
    };
  };
});
