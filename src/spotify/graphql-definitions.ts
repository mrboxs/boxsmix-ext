import type { BoxsmixHost } from './host.ts'

export function registerLibraryGraphqlDefinitions(GraphQL: {
	Definitions?: BoxsmixHost['GraphQL']['Definitions']
}) {
	const GRAPHQL_DEFINITIONS = {
		queryArtistDiscographyAll: {
			name: 'queryArtistDiscographyAll',
			operation: 'query',
			sha256Hash:
				'5e07d323febb57b4a56a42abbf781490e58764aa45feb6e3dc0591564fc56599',
			value: null,
		},
		queryArtistAppearsOn: {
			name: 'queryArtistAppearsOn',
			operation: 'query',
			sha256Hash:
				'9a4bb7a20d6720fe52d7b47bc001cfa91940ddf5e7113761460b4a288d18a4c1',
			value: null,
		},
		queryArtistOverview: {
			name: 'queryArtistOverview',
			operation: 'query',
			sha256Hash:
				'7bdc7185c219898c7a2b659cfff2f8ce066dd2d9a97f8b7c4bde92ccfec28310',
			value: null,
		},
		searchTracks: {
			name: 'searchTracks',
			operation: 'query',
			sha256Hash:
				'59ee4a659c32e9ad894a71308207594a65ba67bb6b632b183abe97303a51fa55',
			value: null,
		},
		searchDesktop: {
			name: 'searchDesktop',
			operation: 'query',
			sha256Hash:
				'db61238974d27839a136c9dc02bfdbe3fab7635f21cf85976ebff9a1ee281345',
			value: null,
		},
		userTopContent: {
			name: 'userTopContent',
			operation: 'query',
			sha256Hash:
				'49ee15704de4a7fdeac65a02db20604aa11e46f02e809c55d9a89f6db9754356',
			value: null,
		},
		queryArtistRelated: {
			name: 'queryArtistRelated',
			operation: 'query',
			sha256Hash:
				'3d031d6cb22a2aa7c8d203d49b49df731f58b1e2799cc38d9876d58771aa66f3',
			value: null,
		},
		fetchExtractedColorForPlaylistEntity: {
			name: 'fetchExtractedColorForPlaylistEntity',
			operation: 'query',
			sha256Hash:
				'b2d6d99fb6237952dfa6638385f9c6085f1b1fb9d0468753ca6ad98ff45adc6f',
			value: null,
		},
		fetchExtractedColorForAlbumEntity: {
			name: 'fetchExtractedColorForAlbumEntity',
			operation: 'query',
			sha256Hash:
				'b2d6d99fb6237952dfa6638385f9c6085f1b1fb9d0468753ca6ad98ff45adc6f',
			value: null,
		},
		fetchExtractedColorForArtistEntity: {
			name: 'fetchExtractedColorForArtistEntity',
			operation: 'query',
			sha256Hash:
				'b2d6d99fb6237952dfa6638385f9c6085f1b1fb9d0468753ca6ad98ff45adc6f',
			value: null,
		},
		getAlbum: {
			name: 'getAlbum',
			operation: 'query',
			sha256Hash:
				'6a74b456cd1735c9193d9e8ec8cc5184cad7ce13572210315229db3975964361',
			value: null,
		},
		queryAlbumTracks: {
			name: 'queryAlbumTracks',
			operation: 'query',
			sha256Hash:
				'6a74b456cd1735c9193d9e8ec8cc5184cad7ce13572210315229db3975964361',
			value: null,
		},
		getTrack: {
			name: 'getTrack',
			operation: 'query',
			sha256Hash:
				'a8ef9e9f02b836feb0da3003c31dbb30decc6f4b473ef89ca88c882386d668de',
			value: null,
		},
		decorateContextTracks: {
			name: 'decorateContextTracks',
			operation: 'query',
			sha256Hash:
				'383de00240775c39a6afe0b1055dc562b2a3930894201f9762f3fc32a74971c7',
			value: null,
		},
	}

	const definitions = GraphQL.Definitions ?? {}
	GraphQL.Definitions = definitions
	for (const [key, def] of Object.entries(GRAPHQL_DEFINITIONS)) {
		if (definitions[key]) continue
		definitions[key] = def
	}
}
