async function main() {
	while (!window.Spicetify?.showNotification) {
		await new Promise((resolve) => setTimeout(resolve, 100))
	}

	window.Spicetify.showNotification('Hello!')
}

export default main
