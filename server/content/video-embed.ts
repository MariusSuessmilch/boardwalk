/**
 * Players that a video area of a slide may load (`ContentSlideVideo.embed`): YouTube without cookies and Google Drive,
 * exactly in the form the import writes. Used by the manifest check, the import and the board, which loads nothing else.
 */
const PLAYER =
	/^https:\/\/(?:www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}(?:\?start=\d{1,6})?|drive\.google\.com\/file\/d\/[A-Za-z0-9_-]{10,100}\/preview)$/

export function isVideoPlayerUrl(url: string): boolean {
	return PLAYER.test(url)
}
