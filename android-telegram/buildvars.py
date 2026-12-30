#!/usr/bin/env python3
"""Matikan layanan Telegram di BuildVars.java. Dipisah dari chit.patch supaya kunci API bawaan tidak ikut disalin."""
import re, sys

path = sys.argv[1] + '/TMessagesProj/src/main/java/org/telegram/messenger/BuildVars.java'
s = open(path, encoding='utf-8').read()

def sub(pattern, repl):
    global s
    s, n = re.subn(pattern, repl, s, count=1)
    if n != 1:
        sys.exit('BuildVars.java berubah, pola tidak cocok: ' + pattern)

for name in ('DEBUG_VERSION', 'LOGS_ENABLED', 'DEBUG_PRIVATE_VERSION'):
    sub(r'(boolean %s = )BuildConfig\.\w+' % name, r'\g<1>false')
for name in ('USE_CLOUD_STRINGS', 'CHECK_UPDATES', 'SUPPORTS_PASSKEYS', 'SUPPORTS_FPNV'):
    sub(r'(boolean %s = )true' % name, r'\g<1>false')
sub(r'(boolean IS_BILLING_UNAVAILABLE = )false', r'\g<1>true')
sub(r'(int APP_ID = )\d+', r'\g<1>0')
for name in ('APP_HASH', 'SAFETYNET_KEY', 'GOOGLE_AUTH_CLIENT_ID'):
    sub(r'(String %s = )"[^"]*"' % name, r'\1""')
open(path, 'w', encoding='utf-8').write(s)
