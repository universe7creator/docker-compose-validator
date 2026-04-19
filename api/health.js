// Docker Compose Validator - Health Check
module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET');
    return res.status(200).end();
  }

  return res.status(200).json({
    status: 'healthy',
    service: 'docker-compose-validator',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    checks: {
      api: 'operational',
      validation: 'ready'
    }
  });
};
