// CRA and the staged build expose REACT_APP_* values to every browser.
function validatePublicEnv(environment) {
  const unsafe = Object.keys(environment).filter((name) =>
    name.startsWith("REACT_APP_") && environment[name] &&
    /SECRET|PASSWORD|PRIVATE|MONGO|DATABASE|API_KEY|ACCESS_KEY|TOKEN/i.test(name)
  );
  if (unsafe.length) {
    throw new Error(`Private configuration cannot be exposed to browsers: ${unsafe.join(", ")}`);
  }
}

module.exports = { validatePublicEnv };
