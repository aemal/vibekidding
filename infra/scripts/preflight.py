#!/usr/bin/env python3
"""Read-only deployment checks. Never print environment values or secrets."""
import argparse
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import sys
from urllib.parse import urlparse


def parse_env(text):
    values = {}
    for number, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        if '=' not in line:
            raise ValueError(f'Unsupported environment syntax at line {number}')
        key, value = line.split('=', 1)
        key, value = key.strip(), value.strip()
        if not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]*', key):
            raise ValueError(f'Invalid environment variable name at line {number}')
        # Compose supports quoted values; remove paired outer quotes, never execute them.
        if value[:1] in ('"', "'"):
            if len(value) < 2 or value[-1] != value[0]:
                raise ValueError(f'Unterminated environment value at line {number}')
            value = value[1:-1]
        else:
            value = value.split(' #', 1)[0].rstrip()
        values[key] = value
    return values


def inspect_config(values, require_public=False):
    checks = []
    def add(name, ok, detail, warning=False):
        checks.append({'name': name, 'status': 'pass' if ok else ('warning' if warning else 'fail'), 'detail': detail})
    public = require_public or values.get('VIBEKIDDING_PUBLIC_MODE', '0') == '1'
    add('controller credential', bool(values.get('VIBEKIDDING_CONTROLLER_TOKEN')), 'Private controller credential must be configured.')
    urls = {}
    for key in ('PUBLIC_ORIGIN', 'VIBEKIDDING_RUNTIME_ORIGIN'):
        raw = values.get(key, '')
        try:
            parsed = urlparse(raw)
            valid = (parsed.scheme in ('http', 'https') and bool(parsed.hostname) and
                     not parsed.username and not parsed.password and not parsed.query and
                     not parsed.fragment and parsed.path in ('', '/') and
                     bool(re.fullmatch(r'[A-Za-z0-9.-]+|::1', parsed.hostname)))
            parsed.port
        except ValueError:
            parsed, valid = None, False
        urls[key] = parsed if valid else None
        add(key, valid, 'Set an absolute HTTP(S) origin with no credentials, path, query or fragment.')
    try:
        valid_port = 1 <= int(values.get('PUBLIC_PORT', '3000')) <= 65535
    except ValueError:
        valid_port = False
    add('gateway port', valid_port, 'PUBLIC_PORT must be a valid TCP port.')
    if public:
        add('public mode', values.get('VIBEKIDDING_PUBLIC_MODE') == '1', 'Set VIBEKIDDING_PUBLIC_MODE=1 for public deployment.')
        add('local test entry disabled', values.get('VIBEKIDDING_LOCAL_TEST_ACCESS', '0') == '0', 'Disable the loopback test entry on a public installation.')
        for key, parsed in urls.items():
            add(key + ' public HTTPS', bool(parsed and parsed.scheme == 'https' and
                parsed.hostname not in ('localhost', '127.0.0.1', '::1') and
                not parsed.hostname.endswith('.localhost')), 'Public origins must use HTTPS and a real hostname.')
        studio, runtime = urls.values()
        add('separate runtime hostname', bool(studio and runtime and studio.hostname != runtime.hostname), 'Studio and per-project runtime base must use distinct hostnames.')
        add('public scheme', values.get('VIBEKIDDING_PUBLIC_SCHEME') == 'https', 'Set VIBEKIDDING_PUBLIC_SCHEME=https when TLS is configured.')
        domain = values.get('BASE_DOMAIN', '')
        valid_domain = bool(re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}', domain))
        add('base domain', valid_domain, 'Set the production base domain.')
        add('gateway runtime hostname', bool(runtime and runtime.hostname == 'apps.' + domain), 'The current Nginx template requires the runtime base hostname to be apps.<BASE_DOMAIN>.')
        add('invite-only email accounts', bool(values.get('VIBEKIDDING_INVITED_EMAILS')), 'Configure invited email addresses before accepting families.')
        provider = values.get('VIBEKIDDING_MAIL_PROVIDER', 'resend')
        if provider == 'smtp':
            port = values.get('SMTP_PORT', '587')
            secure = values.get('SMTP_SECURE', 'true' if port == '465' else 'false')
            mail_ready = (all(values.get(key) for key in ('SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'STUDIO_MAIL_FROM')) and
                          (port, secure) in (('587', 'false'), ('465', 'true')))
        else:
            mail_ready = provider == 'resend' and bool(values.get('RESEND_API_KEY') and values.get('STUDIO_MAIL_FROM'))
        add('email sender', bool(mail_ready), 'Configure a Resend or SMTP sender. Delivery still requires a real acceptance test.', warning=True)
        add('DNS and TLS acceptance', False, 'Verify wildcard runtime DNS, certificate coverage and HTTPS from an external device. Config checks cannot establish this.', warning=True)
    else:
        add('local gateway binding', values.get('BIND_ADDRESS', '127.0.0.1') in ('127.0.0.1', '::1'), 'Use loopback binding for local development.')
        add('public deployment', False, 'Local checks do not establish public hosting or external reachability.', warning=True)
    return checks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--public', action='store_true', help='Require production configuration')
    parser.add_argument('--config-only', action='store_true', help='Skip Docker and filesystem capacity checks')
    parser.add_argument('--json', action='store_true', help='Emit structured check results')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    config = Path(os.environ.get('VIBEKIDDING_STACK_ENV', root / 'infra/local/stack.env'))
    checks = []
    try:
        values = parse_env(config.read_text())
        # Compose gives shell environment precedence over its --env-file.
        values.update({key: value for key, value in os.environ.items() if key in values})
        checks = inspect_config(values, args.public)
    except (OSError, ValueError):
        checks.append({'name': 'configuration file', 'status': 'fail', 'detail': 'Cannot read valid stack configuration. Run bootstrap.sh --configure-only and edit the private file.'})
    if not args.config_only:
        free = shutil.disk_usage(root).free / 1024**3
        try:
            minimum = float(os.environ.get('VIBEKIDDING_MIN_FREE_GB', '10'))
            enough = minimum > 0 and free >= minimum
        except ValueError:
            enough = False
        checks.append({'name': 'build capacity', 'status': 'pass' if enough else 'fail', 'detail': f'{free:.2f} GiB free on the project filesystem; default minimum is 10 GiB. Docker storage may have a separate limit.'})
        commands = [('Docker engine', ['docker', 'info', '--format', '{{.ServerVersion}}']),
                    ('Docker Compose', ['docker', 'compose', 'version', '--short']),
                    ('Compose configuration', ['docker', 'compose', '--project-directory', str(root), '--env-file', str(config), '-f', str(root/'compose.yaml'), 'config', '--quiet'])]
        for name, command in commands:
            try:
                result = subprocess.run(command, capture_output=True, timeout=15, check=False)
                ok = result.returncode == 0
            except (OSError, subprocess.TimeoutExpired):
                ok = False
            checks.append({'name': name, 'status': 'pass' if ok else 'fail', 'detail': 'Available and valid.' if ok else 'Unavailable or invalid. Command output is withheld to protect private configuration.'})
    success = not any(check['status'] == 'fail' for check in checks)
    if args.json:
        print(json.dumps({'ready': success, 'scope': 'configuration' if args.config_only else 'local prerequisites', 'checks': checks}, indent=2))
    else:
        for check in checks:
            print(f"{check['status'].upper()}: {check['name']}: {check['detail']}")
        print('Preflight passed. Deployment and live acceptance are separate steps.' if success else 'Preflight failed. Resolve the listed configuration or prerequisite issues.')
    return 0 if success else 1


if __name__ == '__main__':
    sys.exit(main())
