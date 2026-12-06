#!/bin/zsh
read -rs 'rabbit_groq_key?Paste your Groq API key, then press Enter: ' || exit 1
print
if [[ ! "$rabbit_groq_key" =~ '^gsk_[A-Za-z0-9_-]+$' ]]; then
  print -u2 'That does not look like a Groq API key. Check the value and try again.'
  exit 1
fi
umask 077
if [[ -e .env.groq.local || -L .env.groq.local ]]; then
  print -u2 'A local Groq key file already exists. Remove it before replacing it.'
  exit 1
fi
set -o noclobber
printf 'GROQ_API_KEY=%s\n' "$rabbit_groq_key" > .env.groq.local || exit 1
unset rabbit_groq_key
print 'Groq key saved locally.'
