import { NextRequest, NextResponse } from 'next/server';

interface MeetSpaceResponse {
  name?: string;
  meetingUri?: string;
  meetingCode?: string;
  config?: {
    accessType?: string;
  };
  error?: {
    message?: string;
  };
}

export async function POST(req: NextRequest) {
  const token = req.headers.get('Authorization');
  if (!token || !token.startsWith('Bearer ')) {
    return NextResponse.json({ error: 'Unauthorized: Missing Bearer token' }, { status: 401 });
  }

  try {
    const res = await fetch('https://meet.googleapis.com/v2/spaces', {
      method: 'POST',
      headers: {
        Authorization: token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        config: {
          accessType: 'TRUSTED',
        },
      }),
    });

    const data = (await res.json()) as MeetSpaceResponse;
    if (!res.ok) {
      return NextResponse.json(
        { error: data.error?.message ?? 'Failed to create Google Meet space' },
        { status: res.status }
      );
    }

    return NextResponse.json({
      space: {
        name: data.name ?? '',
        meetingUri: data.meetingUri ?? '',
        meetingCode: data.meetingCode ?? '',
        accessType: data.config?.accessType ?? 'TRUSTED',
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Google Meet API request error' },
      { status: 500 }
    );
  }
}
