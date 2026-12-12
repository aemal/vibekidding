#!/usr/bin/env python3
import importlib.util
import sys
sys.dont_write_bytecode = True
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('preflight', Path(__file__).with_name('preflight.py'))
preflight = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preflight)


class DeploymentPreflightTests(unittest.TestCase):
    def local(self):
        return {'PUBLIC_ORIGIN': 'http://localhost:3230', 'VIBEKIDDING_RUNTIME_ORIGIN': 'http://apps.localhost:3230', 'VIBEKIDDING_CONTROLLER_TOKEN': 'synthetic-only', 'VIBEKIDDING_PUBLIC_MODE': '0', 'BIND_ADDRESS': '127.0.0.1'}

    def public(self):
        return {**self.local(), 'PUBLIC_ORIGIN': 'https://studio.example.com', 'VIBEKIDDING_RUNTIME_ORIGIN': 'https://apps.example.com', 'VIBEKIDDING_PUBLIC_MODE': '1', 'VIBEKIDDING_PUBLIC_SCHEME': 'https', 'BASE_DOMAIN': 'example.com', 'VIBEKIDDING_INVITED_EMAILS': 'fixture@example.com', 'BIND_ADDRESS': '0.0.0.0'}

    def failures(self, values, public=False):
        return [c['name'] for c in preflight.inspect_config(values, public) if c['status'] == 'fail']

    def test_local_pass_does_not_claim_public_acceptance(self):
        self.assertEqual(self.failures(self.local()), [])
        checks = preflight.inspect_config(self.local())
        self.assertEqual(next(c for c in checks if c['name'] == 'public deployment')['status'], 'warning')

    def test_public_validation_requires_real_separate_origins_and_disabled_local_entry(self):
        values = {**self.public(), 'VIBEKIDDING_RUNTIME_ORIGIN': 'https://studio.example.com', 'VIBEKIDDING_LOCAL_TEST_ACCESS': '1'}
        self.assertIn('separate runtime hostname', self.failures(values))
        self.assertIn('local test entry disabled', self.failures(values))
        self.assertIn('gateway runtime hostname', self.failures(values))
        self.assertIn('PUBLIC_ORIGIN public HTTPS', self.failures(self.local(), True))

    def test_public_config_pass_still_has_dns_delivery_acceptance_warnings(self):
        self.assertEqual(self.failures(self.public()), [])
        checks = preflight.inspect_config(self.public())
        self.assertEqual(next(c for c in checks if c['name'] == 'DNS and TLS acceptance')['status'], 'warning')
        self.assertEqual(next(c for c in checks if c['name'] == 'email sender')['status'], 'warning')

    def test_smtp_readiness_requires_a_supported_tls_port_pair(self):
        values = {**self.public(), 'VIBEKIDDING_MAIL_PROVIDER': 'smtp', 'SMTP_HOST': 'smtp.example.com', 'SMTP_USER': 'fixture', 'SMTP_PASSWORD': 'synthetic-only', 'STUDIO_MAIL_FROM': 'fixture@example.com'}
        checks = preflight.inspect_config(values)
        self.assertEqual(next(c for c in checks if c['name'] == 'email sender')['status'], 'pass')
        checks = preflight.inspect_config({**values, 'SMTP_PORT': '465', 'SMTP_SECURE': 'false'})
        self.assertEqual(next(c for c in checks if c['name'] == 'email sender')['status'], 'warning')

    def test_origin_credentials_path_and_invalid_ports_are_rejected_without_disclosure(self):
        for origin in ['https://user:secret@example.com', 'https://example.com/path', 'https://example.com:bad', 'https://example.com/?secret=value']:
            checks = preflight.inspect_config({**self.local(), 'PUBLIC_ORIGIN': origin})
            self.assertIn('PUBLIC_ORIGIN', [c['name'] for c in checks if c['status'] == 'fail'])
            self.assertNotIn(origin, str(checks))
        self.assertIn('gateway port', self.failures({**self.local(), 'PUBLIC_PORT': '99999'}))

    def test_env_parser_does_not_execute_expansions_or_expose_bad_values(self):
        values = preflight.parse_env('KEY="$(touch /tmp/never-run)"\n# Comment\nOTHER=value # comment\n')
        self.assertEqual(values['KEY'], '$(touch /tmp/never-run)')
        self.assertEqual(values['OTHER'], 'value')
        with self.assertRaisesRegex(ValueError, 'line 1'):
            preflight.parse_env('BAD="sensitive-value')


if __name__ == '__main__':
    unittest.main()
