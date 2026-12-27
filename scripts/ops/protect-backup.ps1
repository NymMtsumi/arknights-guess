#requires -Version 7.4
# 只接收已完成的快照。通过 SSH 将字节流送入内存，使用当前用户的 Windows DPAPI 保护。
[CmdletBinding(DefaultParameterSetName='Fetch')]
param(
    [Parameter(Mandatory, ParameterSetName='Fetch')]
    [ValidatePattern('^(?:[\w.-]+@)?[\w][\w.-]*$')][string]$Server,
    [Parameter(Mandatory, ParameterSetName='Fetch')]
    [ValidatePattern('^/(?:[\w-]+/)+(?:snapshot\.db|data\.db\.bak-[\d.-]+-[a-f0-9]{8}|hourly-[\d.-]+-[a-f0-9]{8}\.db)$')]
    [string]$Snapshot,
    [Parameter(Mandatory, ParameterSetName='Fetch')]
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$Sha256,
    [Parameter(ParameterSetName='Fetch')][string]$IdentityFile = "$HOME\.ssh\id_ed25519",
    [Parameter(Mandatory, ParameterSetName='Verify')][string]$Verify
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw '仅支持 Windows 当前用户 DPAPI' }
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
$vault = Join-Path $env:LOCALAPPDATA 'WebAG\Backups'
function Test-EncryptedSnapshot([string]$File, [string]$Hash) {
    $raw = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($File), $null, $scope)
    try {
        if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($raw)) -ne $Hash) { throw '解密后哈希不一致' }
        # 所有检查均在独立内存库进行。SQLite deserialize 要求非 WAL 文件头，
        # 仅在验证完整文件哈希后转换内存副本的读写格式字节，不修改原始备份。
        $info = [Diagnostics.ProcessStartInfo]::new('python')
        $info.UseShellExecute = $false
        $info.RedirectStandardInput = $true
        $info.ArgumentList.Add('-c')
        $info.ArgumentList.Add(@'
import sys,sqlite3
data = sys.stdin.buffer.read()
if data[:16] != b'SQLite format 3\0' or data[18:20] not in (b'\x02\x02', b'\x01\x01'):
    raise ValueError('Invalid SQLite header')
db = sqlite3.connect(':memory:')
db.deserialize(data[:18]+b'\x01\x01'+data[20:])
db.execute('PRAGMA query_only=ON')
if db.execute('PRAGMA integrity_check').fetchall()!=[('ok',)] or db.execute('PRAGMA foreign_key_check').fetchone():
    raise ValueError('Invalid snapshot')
print('Restored in memory; integrity and foreign keys OK; users, games, last id:', db.execute('SELECT (SELECT count(*) FROM users),count(*),max(id) FROM games').fetchone())
db.close()
'@)
        $restore = [Diagnostics.Process]::Start($info)
        try {
            $restore.StandardInput.BaseStream.Write($raw,0,$raw.Length)
            $restore.StandardInput.Close()
            $restore.WaitForExit()
            if ($restore.ExitCode -ne 0) { throw '内存恢复检查失败' }
        } finally { $restore.Dispose() }
    } finally { [Array]::Clear($raw) }
}
if ($PSCmdlet.ParameterSetName -eq 'Verify') {
    $file = (Get-Item -LiteralPath $Verify).FullName
    if ([IO.Path]::GetFileName($file) -notmatch '^snapshot-([a-f0-9]{64})\.dpapi$') { throw '文件名应包含校验值' }
    Test-EncryptedSnapshot $file $Matches[1]
    return
}
$dir = [IO.Directory]::CreateDirectory($vault)
if ($dir.LinkTarget -or $dir.Parent.LinkTarget) { throw '备份目录不能为链接' }
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true,$false)
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    [Security.Principal.WindowsIdentity]::GetCurrent().User,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
[IO.FileSystemAclExtensions]::SetAccessControl($dir,$acl)
$actual = [IO.FileSystemAclExtensions]::GetAccessControl($dir)
$rules = $actual.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
if (!$actual.AreAccessRulesProtected -or $rules.Count -ne 1 -or
    $rules[0].IdentityReference -ne [Security.Principal.WindowsIdentity]::GetCurrent().User) {
    throw '备份目录权限不符合要求'
}
$dest = Join-Path $vault "snapshot-$($Sha256.ToLowerInvariant()).dpapi"
if (Test-Path -LiteralPath $dest) {
    Test-EncryptedSnapshot $dest $Sha256
    return
}
$info = [Diagnostics.ProcessStartInfo]::new('ssh.exe')
$info.UseShellExecute = $false
$info.RedirectStandardOutput = $true
foreach ($arg in @('-n','-T','-C','-F','none','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
    '-o','UpdateHostKeys=no','-o','IdentitiesOnly=yes','-o','ConnectTimeout=15','-o','ServerAliveInterval=15',
    '-i',$IdentityFile,'--',$Server,"cat -- '$Snapshot'")) { $info.ArgumentList.Add($arg) }
$ssh = [Diagnostics.Process]::Start($info)
$bytes = [IO.MemoryStream]::new()
try {
    $ssh.StandardOutput.BaseStream.CopyTo($bytes)
    $ssh.WaitForExit()
    if ($ssh.ExitCode -ne 0 -or $bytes.Length -lt 512) { throw '未收到完整快照' }
    $plain = $bytes.ToArray()
    try {
        if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($plain)) -ne $Sha256) { throw '远端快照校验值不符' }
        $sealed = [Security.Cryptography.ProtectedData]::Protect($plain,$null,$scope)
    } finally { [Array]::Clear($plain) }
} finally {
    [Array]::Clear($bytes.GetBuffer())
    $bytes.Dispose()
    $ssh.Dispose()
}
$temp = Join-Path $vault "$([guid]::NewGuid()).partial"
try {
    [IO.File]::WriteAllBytes($temp,$sealed)
    Test-EncryptedSnapshot $temp $Sha256
    [IO.File]::Move($temp,$dest)
    Write-Output "Verified $dest"
} finally {
    if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp }
}
