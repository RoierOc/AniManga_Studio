import subprocess

from api import sync


def test_project_token_disables_helpers_without_changing_global_config(tmp_path, monkeypatch):
    config = tmp_path / 'gitconfig'
    helper = "!f() { printf 'username=global\\npassword=wrong\\n'; }; f"
    subprocess.run(['git', 'config', '--file', str(config), 'credential.helper', helper], check=True)
    monkeypatch.setenv('GIT_CONFIG_GLOBAL', str(config))
    monkeypatch.setenv('GIT_CONFIG_NOSYSTEM', '1')
    monkeypatch.setattr(sync, '_PROFILE_DIR', tmp_path)

    probe = "!printf 'protocol=https\\nhost=github.com\\n\\n' | git credential fill"
    result = sync._run_git(['-c', 'alias.authprobe=' + probe, 'authprobe'], pat='test-only-token')
    assert 'username=x-access-token' in result.stdout
    assert 'password=test-only-token' in result.stdout
    global_helper = subprocess.run(['git', 'config', '--global', '--get', 'credential.helper'],
                                   capture_output=True, text=True, check=True)
    assert global_helper.stdout.strip() == helper
