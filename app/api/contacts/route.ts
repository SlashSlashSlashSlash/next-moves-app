import { NextRequest, NextResponse } from 'next/server';
import type { EmergencyContact } from '@/lib/geopolitics';

interface PeopleApiResponse {
  connections?: Array<{
    resourceName?: string;
    names?: Array<{ displayName?: string }>;
    emailAddresses?: Array<{ value?: string }>;
    phoneNumbers?: Array<{ value?: string }>;
    photos?: Array<{ url?: string }>;
  }>;
  error?: { message?: string; status?: string };
}

export async function GET(req: NextRequest) {
  const token = req.headers.get('Authorization');
  if (!token || !token.startsWith('Bearer ')) {
    return NextResponse.json({ error: 'Unauthorized: Missing Bearer token' }, { status: 401 });
  }

  try {
    const res = await fetch(
      'https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers,photos&pageSize=100&sortOrder=FIRST_NAME_ASCENDING',
      {
        headers: { Authorization: token },
        cache: 'no-store',
      }
    );

    const data = (await res.json()) as PeopleApiResponse;
    if (!res.ok) {
      return NextResponse.json(
        { error: data.error?.message ?? 'Failed to fetch Google Contacts' },
        { status: res.status }
      );
    }

    const contacts: EmergencyContact[] = (data.connections ?? [])
      .map((person, index) => {
        const name = person.names?.[0]?.displayName;
        const email = person.emailAddresses?.[0]?.value;
        const phone = person.phoneNumbers?.[0]?.value;
        const photoUrl = person.photos?.[0]?.url;
        if (!name && !email && !phone) return null;
        return {
          id: person.resourceName ?? `google-contact-${index}`,
          name: name ?? email ?? phone ?? 'Unnamed Contact',
          email,
          phone,
          photoUrl,
          source: 'GOOGLE_CONTACTS' as const,
        };
      })
      .filter((c): c is NonNullable<typeof c> => c !== null);

    return NextResponse.json({ contacts });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Google Contacts request error' },
      { status: 500 }
    );
  }
}
