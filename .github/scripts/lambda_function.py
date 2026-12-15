import json
import os
import urllib.error
import urllib.request


def lambda_handler(event, context):
    webhook_url = os.environ['DISCORD_WEBHOOK_URL']

    for record in event.get('Records', []):
        sns = record.get('Sns', {})
        subject = sns.get('Subject') or 'AWS Alert'

        try:
            body = json.loads(sns.get('Message', '{}'))
            alarm_name = body.get('AlarmName') or subject
            new_state = body.get('NewStateValue') or 'UNKNOWN'
            reason = body.get('NewStateReason') or 'No reason provided'
        except Exception:
            alarm_name = subject
            new_state = 'ALARM'
            reason = sns.get('Message') or 'No message'

        color = 15158332 if new_state == 'ALARM' else 3066993

        payload = {
            "content": "**" + alarm_name + "** is " + new_state,
            "embeds": [
                {
                    "title": alarm_name,
                    "description": reason,
                    "color": color
                }
            ]
        }

        data = json.dumps(payload).encode('utf-8')
        req = urllib.request.Request(
            webhook_url,
            data=data,
            headers={
                'Content-Type': 'application/json',
                'User-Agent': 'DiscordBot (https://github.com/discord/discord-api-docs, 10)'
            },
            method='POST'
        )
        with urllib.request.urlopen(req, timeout=9) as resp:
            print("Discord status: " + str(resp.status))

    return {"statusCode": 200, "body": "OK"}
