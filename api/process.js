// Docker Compose Validator API
// Process endpoint for server-side validation

module.exports = async (req, res) => {
  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { compose, validateStrict = false } = req.body || {};

    if (!compose || typeof compose !== 'string') {
      return res.status(400).json({
        valid: false,
        errors: [{ type: 'error', message: 'No compose configuration provided', line: 0 }]
      });
    }

    const result = validateDockerCompose(compose, validateStrict);
    return res.status(200).json(result);

  } catch (error) {
    console.error('Validation error:', error);
    return res.status(500).json({
      valid: false,
      errors: [{ type: 'error', message: 'Internal validation error', line: 0 }]
    });
  }
};

function validateDockerCompose(content, strict = false) {
  const errors = [];
  const warnings = [];
  const info = [];
  const lines = content.split('\n');

  // Track state
  const state = {
    inServices: false,
    currentService: null,
    hostPorts: new Map(),
    volumes: new Set(),
    networks: new Set(),
    services: new Set(),
    indentStack: []
  };

  // Basic YAML structure validation
  let hasVersion = false;
  let hasServices = false;
  let hasNetworks = false;
  let hasVolumes = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    const trimmed = line.trim();

    // Skip empty lines and comments
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Check indentation (multiple of 2 spaces)
    const indent = line.length - line.trimStart().length;
    if (indent % 2 !== 0) {
      errors.push({
        type: 'error',
        message: `Invalid indentation at line ${lineNum}: ${indent} spaces (should be multiple of 2)`,
        line: lineNum
      });
    }

    // Detect top-level keys
    if (indent === 0) {
      if (trimmed.startsWith('version:')) {
        hasVersion = true;
        const versionMatch = trimmed.match(/version:\s*["']?([^"'\s]+)["']?/);
        if (versionMatch) {
          const version = versionMatch[1];
          const supportedVersions = ['2', '2.0', '2.1', '2.2', '2.3', '2.4', '3', '3.0', '3.1', '3.2', '3.3', '3.4', '3.5', '3.6', '3.7', '3.8', '3.9'];
          if (!supportedVersions.includes(version)) {
            warnings.push({
              type: 'warning',
              message: `Version ${version} may not be supported. Consider using 3.8 or 3.9`,
              line: lineNum
            });
          }
        }
      }
      if (trimmed.startsWith('services:')) {
        hasServices = true;
        state.inServices = true;
      }
      if (trimmed.startsWith('networks:')) {
        hasNetworks = true;
        state.inServices = false;
      }
      if (trimmed.startsWith('volumes:')) {
        hasVolumes = true;
        state.inServices = false;
      }
    }

    // Service-level validation
    if (state.inServices && indent === 2 && !trimmed.includes(':')) {
      const serviceName = trimmed.replace(/:$/, '');
      if (serviceName) {
        state.currentService = serviceName;
        state.services.add(serviceName);

        // Check for valid service name
        if (!/^[a-zA-Z0-9_-]+$/.test(serviceName)) {
          errors.push({
            type: 'error',
            message: `Invalid service name "${serviceName}" at line ${lineNum}. Use only alphanumeric characters, hyphens, and underscores.`,
            line: lineNum
          });
        }
      }
    }

    // Port validation
    const portMatch = line.match(/-\s*["']?(\d+)(?::(\d+))?(?:\/(tcp|udp))?["']?/);
    if (portMatch && state.currentService) {
      const hostPort = portMatch[1];
      const containerPort = portMatch[2] || hostPort;
      const protocol = portMatch[3] || 'tcp';

      // Check for well-known ports
      const wellKnownPorts = [22, 25, 53, 80, 443, 3306, 5432, 6379, 27017, 9200];
      if (wellKnownPorts.includes(parseInt(hostPort))) {
        warnings.push({
          type: 'warning',
          message: `Service "${state.currentService}" is using well-known port ${hostPort}. This may conflict with system services.`,
          line: lineNum
        });
      }

      // Check for port conflicts
      const portKey = `${hostPort}/${protocol}`;
      if (state.hostPorts.has(portKey)) {
        const existingService = state.hostPorts.get(portKey);
        if (existingService !== state.currentService) {
          errors.push({
            type: 'error',
            message: `Port conflict: Port ${hostPort}/${protocol} is already used by service "${existingService}" (line ${state.hostPorts.get(portKey + '_line')}) and "${state.currentService}"`,
            line: lineNum
          });
        }
      } else {
        state.hostPorts.set(portKey, state.currentService);
        state.hostPorts.set(portKey + '_line', lineNum);
      }
    }

    // Volume validation
    const volumeMatch = line.match(/-\s*["']?([^"']+):([^"']+)(?::(ro|rw|z|Z))?["']?/);
    if (volumeMatch) {
      const hostPath = volumeMatch[1];
      const containerPath = volumeMatch[2];

      // Check for relative paths
      if (hostPath.startsWith('/')) {
        warnings.push({
          type: 'warning',
          message: `Using absolute path "${hostPath}" may not work on all systems. Consider using relative paths or named volumes.`,
          line: lineNum
        });
      }

      // Check for sensitive paths
      const sensitivePaths = ['/etc', '/bin', '/sbin', '/usr', '/lib', '/var'];
      if (sensitivePaths.some(p => containerPath.startsWith(p))) {
        warnings.push({
          type: 'warning',
          message: `Mounting to system path "${containerPath}" may cause issues`,
          line: lineNum
        });
      }
    }

    // Environment variable validation
    if (line.includes('env_file:') || line.includes('env_file :')) {
      const envFileMatch = line.match(/env_file:\s*["']?([^"'\s]+)["']?/);
      if (envFileMatch) {
        info.push({
          type: 'info',
          message: `env_file reference: ${envFileMatch[1]}`,
          line: lineNum
        });
      }
    }

    // depends_on validation
    const dependsMatch = line.match(/-\s*([^\s]+)$/);
    if (state.currentService && dependsMatch && line.trim().startsWith('-') && lines[i-1] && lines[i-1].includes('depends_on')) {
      const depService = dependsMatch[1].replace(/:$/, '');
      if (!state.services.has(depService)) {
        // Will be checked after all services are parsed
      }
    }

    // Image validation
    const imageMatch = line.match(/image:\s*["']?([^"'\s]+)["']?/);
    if (imageMatch) {
      const image = imageMatch[1];
      if (!image.includes(':')) {
        warnings.push({
          type: 'warning',
          message: `Image "${image}" does not specify a tag. Using "latest" by default, which may cause unexpected updates.`,
          line: lineNum
        });
      }
    }
  }

  // Post-validation checks
  if (!hasServices) {
    errors.push({
      type: 'error',
      message: 'No services section found. At least one service is required.',
      line: 0
    });
  }

  // Check for depends_on references to non-existent services
  const dependsRegex = /depends_on:\s*\n((?:\s+-\s*[^\n]+\n?)+)/g;
  let dependsMatch;
  while ((dependsMatch = dependsRegex.exec(content)) !== null) {
    const deps = dependsMatch[1].match(/-\s*([^\s]+)/g) || [];
    deps.forEach(dep => {
      const serviceName = dep.replace(/-\s*/, '').replace(/:$/, '');
      if (!state.services.has(serviceName)) {
        errors.push({
          type: 'error',
          message: `Service references non-existent dependency "${serviceName}" in depends_on`,
          line: 0
        });
      }
    });
  }

  // Check for build + image conflict
  const serviceBlocks = content.match(/services:\s*\n([\s\S]*?)(?:\n\w+:|$)/);
  if (serviceBlocks) {
    const serviceMatches = serviceBlocks[1].match(/(\w+):\s*\n([\s\S]*?)(?=\n\s*\w+:|\n\n|$)/g) || [];
    serviceMatches.forEach(block => {
      const hasBuild = block.includes('build:');
      const hasImage = block.includes('image:');
      if (hasBuild && hasImage) {
        warnings.push({
          type: 'warning',
          message: 'Service has both "build" and "image" specified. Only one should be used.',
          line: 0
        });
      }
    });
  }

  const result = {
    valid: errors.length === 0,
    stats: {
      lines: lines.length,
      services: state.services.size,
      ports: state.hostPorts.size / 2,
      volumes: state.volumes.size
    },
    errors,
    warnings,
    info
  };

  if (strict && warnings.length > 0) {
    result.valid = false;
  }

  return result;
}
